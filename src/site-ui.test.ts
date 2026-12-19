import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildKit, buildMail, fixesOf, MAIL_LIMIT, pillarsOf } from "../public/site-scan.js";

const home = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const shop = "https://shop.example/";
const event = (body: object) => JSON.stringify(body) + "\n";
const snippet = { file: "product.html", lang: "html", where: "In <head>", code: '<img src="x" onerror="alert(1)">\n<script>throw 1</script>' };
const report = {
  checkedAt: "2026-12-16T00:00:00Z", cached: false, more: 3, analysis: "nexus", model: "test-model",
  signals: { robots: "found", sitemap: "found", llmsTxt: "absent", promptTxt: "unverified", agentCard: "found", mcp: "absent", webmcp: "found", blockedBots: [] },
  pages: [
    { url: shop, title: '<b>Home</b>', status: "checked", offers: 2, evidence: [] },
    { url: shop + "cart", title: "", status: "skipped", reason: "Blocked by robots.txt", offers: 0, evidence: [] },
  ],
  findings: [
    { id: "a", category: "catalog", severity: "low", title: "Low one", fix: "Fix low.", retest: "r", urls: [shop], evidence: [] },
    { id: "b", category: "buyer-journey", severity: "high", title: "High one", fix: "Fix high.", retest: "r", urls: [shop, shop + "x"], evidence: [], snippet },
  ],
  pillars: {
    discover: { verdict: "pass", summary: "<i>Found</i> everything" },
    list: { verdict: "partial", summary: "Some prices missing" },
    buy: { verdict: "fail", summary: "No checkout" },
  },
};
const done = (changes = {}) => event({ type: "result", report: { ...report, ...changes } });

async function setup(responses: Response[]) {
  const { window } = new JSDOM(home, { url: "https://test.example/" });
  const doc = window.document;
  const get = (id: string) => doc.getElementById(id) as any;
  const calls: { path: string; options: RequestInit }[] = [];
  vi.stubGlobal("document", doc);
  vi.stubGlobal("location", window.location);
  vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => {}) }, modelContext: undefined });
  vi.stubGlobal("fetch", async (path: string, options: RequestInit) => {
    calls.push({ path, options });
    if (path !== "/api/site-scan" || !responses.length) throw Error("Unexpected request");
    return responses.shift();
  });
  await import("../public/app.js");
  get("url").value = shop;
  return { get, doc, window, calls, submit: () => get("scan-form").requestSubmit() };
}

describe("home page", () => {
  it("has the new hero and none of the removed sections", () => {
    const doc = new JSDOM(home).window.document;
    expect(doc.querySelector("h1")?.textContent).toBe("Can AI discover you, list you and buy from you?");
    expect(doc.querySelector("label[for=url]")?.textContent).toBe("Your website");
    expect(doc.getElementById("scan-button")?.textContent).toBe("Check my site");
    expect(doc.querySelector('input[type=checkbox]')).toBeNull();
    const text = doc.body.textContent ?? "";
    for (const gone of ["Spoke", "Ora", "StellarFirm", "Marketplace", "A2A", "Agent Card", "Nexus", "WebMCP", "sandbox"])
      expect(text).not.toContain(gone);
    expect(doc.querySelector('[data-offer-id=engineering] a[href="/request/"]')).not.toBeNull();
    expect(doc.querySelector('[data-offer-id=engineering] a[href="/service-terms/"]')).not.toBeNull();
    expect(doc.querySelectorAll("[style], script:not([src]):not([type])")).toHaveLength(0);
  });
});

describe("report data", () => {
  it("derives pillars from finding categories when the report has none", () => {
    const pillars = pillarsOf({ ...report, pillars: undefined });
    expect(pillars.map(p => [p.key, p.verdict])).toEqual([["discover", "pass"], ["list", "partial"], ["buy", "fail"]]);
  });
  it("orders fixes by severity and ignores malformed snippets", () => {
    const fixes = fixesOf({ findings: [...report.findings, { title: "Odd", severity: "high", snippet: { code: 4 } }] });
    expect(fixes.map(f => f.title)).toEqual(["High one", "Odd", "Low one"]);
    expect(fixes[1].snippet).toBeNull();
  });
  it("maps discovery findings to the Discover pillar", () => {
    const finding = { id: "llms-txt", category: "discovery", severity: "low", title: "No llms.txt for AI agents", fix: "Add it.", retest: "r", urls: [shop], evidence: [] };
    const pillars = pillarsOf({ pages: report.pages, findings: [finding] });
    expect(pillars.map(p => [p.key, p.verdict])).toEqual([["discover", "partial"], ["list", "pass"], ["buy", "pass"]]);
    expect(pillars[0].summary).toContain("No llms.txt");
  });
  it("merges AI fixes with findings that write the same file", () => {
    const ai = [
      { title: "Show buyers your price", why: "Agents read JSON-LD.", pages: [shop], severity: "high", snippet: { ...snippet } },
      { title: "Explain your returns", why: "Buyers ask.", pages: [shop], severity: "low" },
    ];
    const fixes = fixesOf({ ...report, aiFixes: ai });
    expect(fixes.map(f => f.title)).toEqual(["Show buyers your price", "Explain your returns", "Low one"]);
    expect(fixes[0].why).toBe("Agents read JSON-LD.");
    expect(fixes[0].pages).toEqual([shop, shop + "x"]);
    expect(fixes[0].snippet?.file).toBe("product.html");
    expect(fixes.map(f => f.title)).not.toContain("High one");
  });
  it("cuts the email body and says where the full code is", () => {
    const big = { ...report.findings[1], snippet: { ...snippet, code: "x".repeat(5000) } };
    const mail = buildMail("shop.example", fixesOf({ findings: [big] }), "dev@example.com");
    expect(mail.truncated).toBe(true);
    expect(MAIL_LIMIT).toBe(1900);
    expect(mail.href.length).toBeLessThanOrEqual(1900);
    expect(mail.body).toContain("Full code is in the attached download (agent-ready-fixes-shop.example.zip).");
    const symbols = { ...big, snippet: { ...snippet, code: "<🚲>\n&=?#".repeat(900) } };
    expect(buildMail("shop.example", fixesOf({ findings: [symbols] }), "dev@example.com").href.length).toBeLessThanOrEqual(1900);
    expect(mail.href.startsWith("mailto:dev@example.com?subject=")).toBe(true);
    expect(decodeURIComponent(mail.href)).toContain("Agent Ready fixes for shop.example");
    const small = buildMail("shop.example", fixesOf(report));
    expect(small.truncated).toBe(false);
    expect(small.body).toContain("High one");
  });
  it("builds a valid ZIP with a README and the bundle, or snippet files as a fallback", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kit-"));
    for (const [name, rep] of [["bundle", { ...report, bundle: [{ file: "../llms.txt", lang: "text", code: "# Shop" }, { file: "README.md", lang: "text", code: "x" }] }], ["fallback", report]] as const) {
      const kit = buildKit("shop.example", rep, fixesOf(rep));
      expect(kit.name).toBe("agent-ready-fixes-shop.example.zip");
      const bytes = Buffer.from(await kit.blob.arrayBuffer());
      expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
      expect(bytes.readUInt32LE(bytes.length - 22)).toBe(0x06054b50);
      const path = join(dir, name + ".zip");
      writeFileSync(path, bytes);
      const listing = execFileSync("unzip", ["-l", path]).toString();
      expect(listing).toContain("README.md");
      expect(listing).toContain(name === "bundle" ? "llms.txt" : "product.html");
      expect(listing).not.toContain("..");
      execFileSync("unzip", ["-tq", path]);
    }
  });
});

describe("report page", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("streams progress, posts only the url and renders pillars and fixes as text", async () => {
    const encoder = new TextEncoder();
    let send: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start(c) { send = c; } });
    const { get, calls, submit, doc } = await setup([new Response(stream)]);
    submit();
    expect(get("scan-button").disabled).toBe(true);
    send!.enqueue(encoder.encode(event({ type: "progress", checked: 7, total: 21 })));
    await vi.waitFor(() => expect(get("scan-status").textContent).toBe("Checked 7 of 21 pages"));
    expect(get("scan-progress").max).toBe(21);
    send!.enqueue(encoder.encode(event({ type: "progress", checked: 1, total: 20 })));
    await vi.waitFor(() => expect(get("scan-progress").max).toBe(20));
    send!.enqueue(encoder.encode(done()));
    send!.close();
    await vi.waitFor(() => expect(get("report").hidden).toBe(false));
    // The final count replaces "Checked 1 of 20": two pages came back, so the bar is full.
    expect(get("scan-status").textContent).toBe("Checked 2 pages");
    expect(get("scan-progress").value).toBe(get("scan-progress").max);
    expect(get("scan-progress").max).toBe(2);
    expect(calls[0]?.options.body).toBe(JSON.stringify({ url: shop }));
    expect(calls[0]?.options.headers).toMatchObject({ accept: "application/x-ndjson" });
    expect([...get("pillars").querySelectorAll("li")].map((li: any) => li.querySelector("h3").textContent + ":" + li.querySelector(".verdict").textContent))
      .toEqual(["Discover:Pass", "List:Needs work", "Buy:Failing"]);
    expect(get("pillars").textContent).toContain("<i>Found</i> everything");
    expect(get("fix-list").children).toHaveLength(2);
    expect(get("fix-list").firstElementChild.textContent).toContain("High one");
    expect(get("fix-list").querySelector("code").textContent).toContain('<img src="x" onerror="alert(1)">');
    expect(get("fix-list").querySelectorAll(".line")).toHaveLength(2);
    expect(get("report").querySelector("img, script, b, i")).toBeNull();
    expect(get("pages-summary").textContent).toBe("Pages we checked (2)");
    expect(get("pages-body").textContent).toContain("Blocked by robots.txt");
    expect(get("files").hidden).toBe(false);
    expect(get("files-body").textContent).toContain("/robots.txt");
    expect(get("files-body").textContent).toContain("/prompt.txt");
    expect(get("files-body").textContent).toContain("Couldn't check");
    expect(get("files-body").textContent).toContain("A2A");
    expect(get("files-body").textContent).toContain("/.well-known/mcp.json");
    expect(get("files-body").textContent).toContain("WebMCP");
    expect(get("model-note").textContent).toBe("Checked by test-model on Fireworks");
    expect(doc.activeElement).toBe(get("report-title"));
  });

  it("copies code, downloads the ZIP and prepares the email", async () => {
    const { get, doc, window, submit } = await setup([new Response(done({ analysis: "rules" }))]);
    submit();
    await vi.waitFor(() => expect(get("report").hidden).toBe(false));
    expect(get("model-note").textContent).toBe("Checked with automated rules");
    const copy = get("fix-list").querySelector(".copy");
    copy.click();
    await vi.waitFor(() => expect(copy.textContent).toBe("Copied"));
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    const clicks: any[] = [];
    vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (this: any) { clicks.push({ href: this.href, download: this.download }); });
    get("download-all").click();
    expect(clicks[0].download).toBe("agent-ready-fixes-shop.example.zip");
    expect((create.mock.calls[0]![0] as Blob).type).toBe("application/zip");
    get("email-toggle").click();
    expect(get("email-form").hidden).toBe(false);
    get("email-form").requestSubmit();
    expect(clicks).toHaveLength(1);
    get("email").value = "dev@example.com";
    get("email-form").requestSubmit();
    expect(clicks).toHaveLength(3);
    expect(clicks[1].download).toContain(".zip");
    expect(clicks[2].href.length).toBeLessThanOrEqual(1900);
    expect(clicks[2].href).toMatch(/^mailto:dev@example.com\?subject=Agent%20Ready%20fixes%20for%20shop.example/);
    expect(doc.body.textContent).toContain("Where to paste:");
  });

  it("renders the AgentReady v2.0.1 checklist as text", async () => {
    const standard = {
      version: "2.0.1", source: "https://www.agentready.org",
      summary: { pass: 1, partial: 0, fail: 1, unverified: 0, notApplicable: 0, mustFail: ["AR-READ-02"], mustUnverified: [], conforms: false },
      checks: [
        { id: "AR-FIND-01", category: "find", level: "MUST", title: "Allow agents", status: "pass", evidence: "robots.txt allows crawlers." },
        { id: "AR-READ-02", category: "read", level: "MUST", title: "Accurate status codes", status: "fail", evidence: "A missing path returned HTTP 200." },
      ],
    };
    const { get, submit } = await setup([new Response(done({ standard }))]);
    submit();
    await vi.waitFor(() => expect(get("report").hidden).toBe(false));
    expect(get("standard").hidden).toBe(false);
    expect(get("standard-summary").textContent).toContain("MUST gaps: AR-READ-02");
    expect(get("standard-list").textContent).toContain("AR-FIND-01");
    expect(get("standard-list").textContent).toContain("Accurate status codes");
    expect(get("standard-list").textContent).toContain("A missing path returned HTTP 200.");
  });

  it("shows why a check stopped and clears errors on the next try", async () => {
    const stopped = { pages: [{ url: shop, status: "skipped", reason: "Blocked by robots.txt", offers: 0, evidence: [] }], findings: [] };
    const { get, submit } = await setup([
      new Response(event({ type: "error", error: "Site unavailable." })),
      new Response(done(stopped)),
    ]);
    submit();
    await vi.waitFor(() => expect(get("scan-status").textContent).toBe("Site unavailable."));
    expect(get("report").hidden).toBe(true);
    expect(get("scan-button").disabled).toBe(false);
    submit();
    await vi.waitFor(() => expect(get("report").hidden).toBe(false));
    expect(get("report-stop").textContent).toBe("Blocked by robots.txt");
    expect(get("report-body").hidden).toBe(true);
  });

  it("allows cancellation", async () => {
    const { get, calls, submit } = await setup([new Response(done())]);
    submit();
    get("scan-cancel").click();
    expect(calls[0]?.options.signal?.aborted).toBe(true);
    await vi.waitFor(() => expect(get("scan-status").textContent).toContain("canceled"));
    expect(get("report").hidden).toBe(true);
  });
});
