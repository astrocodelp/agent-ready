import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ARTIFACTS } from "./generate.js";
import { makeHandoff, usableDraft } from "../public/engineer-handoff.js";
import { planRpc } from "./readiness-agent.js";
const request = (text: string) => ({
  jsonrpc: "2.0", id: 1, method: "SendMessage",
  params: { message: { role: "ROLE_USER", messageId: "test", parts: [{ text }] } },
});
const reply = (text: string, version: string | undefined = "1.0") => planRpc(request(text), version, () => "reply-id");
describe("free public A2A planner", () => {
  it.each(["catalog", "services", "general"])("returns read-only guidance for %s", (topic) => {
    expect(reply(` ${topic.toUpperCase()} `)).toMatchObject({
      result: { message: { role: "ROLE_AGENT", parts: [{ data: {
        topic,
        workshop: `https://agent-ready-phi-one.vercel.app/workshop/?topic=${topic}`,
        nextStep: expect.stringContaining({ catalog: "Palm & Dune", services: "Fix Bay", general: "checklist" }[topic]!),
      } }] } },
    });
  });
  it("does not fetch or take arbitrary actions", () => {
    expect(reply("https://example.com")).toHaveProperty("error.code", -32602);
    expect(reply("publish the site")).toHaveProperty("error.code", -32602);
  });
  it("rejects mixed payloads", () => {
    const mixed = request("catalog");
    Object.assign(mixed.params.message.parts[0]!, { data: { action: "publish" } });
    expect(planRpc(mixed, "1.0", () => "unused")).toHaveProperty("error.code", -32602);
  });
  it("rejects unsupported version", () => {
    expect(reply("catalog", "0.3")).toHaveProperty("error.code", -32009);
  });
});

const report = {
  scan: {
    url: "https://shop.example/gifts",
    evidenceHash: "sample-evidence",
    score: 60,
    site: { hasLlmsTxt: false, webmcpTools: [], agentCardValid: false, agentCard: null },
    sections: [{ title: "A2A card", score: 100, checks: [
      { label: "Live endpoint", status: "untested", pass: false, detail: "No invocation." },
      { label: "Card", pass: true, detail: "<img src=untrusted>" },
    ] }],
  },
  links: { list: "https://example.com", setup: "https://example.com/setup" },
  plan: "Example plan",
};
const file = (artifact: string, content: string, ok: boolean) => ({
  type: "file", artifact, path: ARTIFACTS.find(({ id }) => id === artifact)?.path, ok, content, notes: [],
});
const stream = (...events: unknown[]) =>
  new Response([...events, { type: "end", totalMs: 200 }].map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));
const form = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");

describe("hosted scan and handoff", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function load(responses: Response[], overrides = {}) {
    const { window } = new JSDOM(form, { url: "https://test.example" });
    const selections: unknown[] = [];
    vi.stubGlobal("document", window.document);
    vi.stubGlobal("location", window.location);
    vi.stubGlobal("fetch", async (path: string, options: RequestInit) => {
      if (path === "/api/status") return Response.json({ nexus: true, artifacts: ARTIFACTS });
      if (path.startsWith("/api/scan?")) return Response.json({ ...report, scan: { ...report.scan, ...overrides } });
      if (path !== "/api/generate") throw new Error("Unexpected request");
      selections.push(JSON.parse(String(options.body)));
      return responses.shift();
    });
    await import("../public/app.js");
    const find = (selector: string) => window.document.querySelector(selector);
    find("#url").value = report.scan.url;
    find("#scan-form").requestSubmit();
    await vi.waitFor(() => expect(find("#report").hidden).toBe(false));
    return { find, selections };
  }

  it("preselects missing files, blocks rejected downloads and retries only the failed file", async () => {
    const { find, selections } = await load([
      stream(file("llms", "# Shop", true), file("webmcp", "rejected code", false)),
      stream(file("webmcp", "checked tools", true)),
    ]);
    expect(find(".untested").textContent).toBe("Untested");
    expect(find("#sections img")).toBeNull();
    find("#generate-button").click();
    await vi.waitFor(() => expect(find("#generate-status").textContent).toContain("1 of 2"));
    expect(selections).toEqual([{ url: report.scan.url, only: ["llms", "webmcp"], evidenceHash: report.scan.evidenceHash }]);
    expect(find(".file:last-child button").disabled).toBe(true);
    expect(find(".file:last-child button:last-child").disabled).toBe(true);
    expect(find(".file:first-child button").disabled).toBe(false);
    expect(find("#file-list").textContent).not.toContain("rejected code");
    find("#email-engineer").click();
    expect(find("#engineer-email-preview").textContent).toContain("llms.txt");
    expect(find("#engineer-email-preview").textContent).not.toContain("webmcp-tools.js");
    find("#generate-button").click();
    await vi.waitFor(() => expect(find("#handoff-status").textContent).toContain("2 drafts"));
    expect(selections[1]).toMatchObject({ only: ["webmcp"] });
    expect(find("#engineer-email").hidden).toBe(true);
    expect(find(".file:last-child button").disabled).toBe(false);
  });

  it("keeps a private scan out of drafting", async () => {
    const { find, selections } = await load([], { generationBlocked: "Private page" });
    expect(find("#draft-help").textContent).toContain("Private page");
    expect(find("#draft-controls").hidden).toBe(true);
    find("#generate-button").click();
    expect(selections).toEqual([]);
  });

  it("withdraws older drafts if the page changes during a retry", async () => {
    const { find } = await load([
      stream(file("llms", "# Old shop", true), { type: "error", artifact: "webmcp", message: "No usable tools." }),
      Response.json({ error: "Scan again" }, { status: 409 }),
    ]);
    find("#generate-button").click();
    await vi.waitFor(() => expect(find("#handoff-status").textContent).toContain("1 draft"));
    find("#generate-button").click();
    await vi.waitFor(() => expect(find("#generate-status").textContent).toBe("Scan again"));
    expect(find(".file:first-child button").disabled).toBe(true);
    expect(find("#file-list").textContent).not.toContain("# Old shop");
    expect(find("#handoff-status").textContent).toContain("plan only");
  });

  it("does not export an incomplete stream or wrong-path draft", async () => {
    const { find } = await load([stream(
      { type: "delta", artifact: "llms", text: "incomplete text" },
      { ...file("webmcp", "mismatched", true), path: "listing.md" },
    )]);
    find("#generate-button").click();
    await vi.waitFor(() => expect(find("#generate-status").textContent).toContain("0 of 2"));
    expect(find("#handoff-status").textContent).toContain("plan only");
    expect(find("#file-list").textContent).not.toContain("incomplete text");
    expect(find("#file-list").textContent).not.toContain("mismatched");
  });

  it("requires selection for an already covered page and a fresh review after evidence changes", async () => {
    const { find, selections } = await load([Response.json({ error: "Page changed" }, { status: 409 })], {
      site: { hasLlmsTxt: true, webmcpTools: ["lookup"], agentCardValid: true },
    });
    expect(find("#generate-button").disabled).toBe(true);
    expect(find('input[value="agent-card"]')).toBeNull();
    find('input[value="listing"]').click();
    find("#generate-button").click();
    await vi.waitFor(() => expect(find("#generate-status").textContent).toBe("Page changed"));
    expect(selections[0]).toMatchObject({ only: ["listing"] });
    expect(find("#draft-controls").hidden).toBe(true);
    expect(find("#handoff-status").textContent).toContain("plan only");
  });

  it("exports only allowed, checked, nonempty drafts and preserves untested status", async () => {
    const files = [
      file("llms", "   ", true), file("agent-card", "template content", true),
      file("webmcp", "rejected code", false), { path: "../notes.md", ok: true, content: "outside" },
    ];
    expect(files.map(usableDraft)).toEqual([false, true, false, false]);
    const kit = makeHandoff(report, files);
    expect(kit.fileCount).toBe(1);
    const text = await kit.archive.text();
    expect(text).toContain("agent-card.template.json");
    expect(text).toContain('"status": "untested"');
    expect(text).not.toContain("rejected code");
    expect(text).not.toContain("../notes.md");
  });
});
