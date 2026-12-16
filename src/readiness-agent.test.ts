import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { validateAgentCard } from "./core/card.js";
import { ARTIFACTS } from "./generate.js";
import { makeHandoff, usableDraft } from "../public/engineer-handoff.js";
import { planRpc } from "./readiness-agent.js";
import { createApp, LIMITS } from "./server.js";
const request = (text: string) => ({
  jsonrpc: "2.0", id: 1, method: "SendMessage",
  params: { message: { role: "ROLE_USER", messageId: "test", parts: [{ text }] } },
});
const configured = (text: string, configuration: unknown) => {
  const rpc = request(text);
  return { ...rpc, params: { ...rpc.params, configuration } };
};
const textOnly = { acceptedOutputModes: ["text/plain"], returnImmediately: true };
const connectionTest = "StellarFirm connection test: reply with one short sentence that says hello. No real work is requested.";
const reply = (text: string, version: string | undefined = "1.0") => planRpc(request(text), version, () => "reply-id");
describe("free public A2A planner", () => {
  it.each(["catalog", "services", "general"])("returns read-only guidance for %s", (topic) => {
    expect(reply(` ${topic.toUpperCase()} `)).toMatchObject({
      result: { message: { role: "ROLE_AGENT", parts: [{ data: {
        topic,
        workshop: `https://agent-ready-phi-one.vercel.app/workshop/?topic=${topic}`,
        nextStep: expect.stringContaining({ catalog: "Palm & Dune", services: "Fix Bay", general: "checklist" }[topic]!),
      } }, { text: expect.stringContaining(`/workshop/?topic=${topic}`) }] } },
    });
  });
  it("preserves the case of the public URL and rejects arbitrary actions", () => {
    expect(reply("https://shop.example/Gifts")).toEqual({ id: 1, scanUrl: "https://shop.example/Gifts" });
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

describe("A2A public page review", () => {
  const page = "https://shop.example/Gifts";
  const html = `<head><title>Private fixture text</title><meta name="description" content="Catalog">
    <link rel="canonical" href="${page}">
    <script src="/untrusted.js"></script>
    <script type="application/ld+json">{"@type":"Product"}</script></head>
    <body><h1>Gifts</h1><p>${"Fictional gift box ".repeat(10)}</p><a href="/">Shop</a></body>`;
  const ok = { status: 200, contentType: "text/html; charset=utf-8", body: html, privateResponse: false };

  function fixture() {
    const fetcher = vi.fn(async () => ok);
    const app = createApp({ fetcher, nexus: null });
    async function call(payload: unknown, path = "/api/a2a") {
      const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(payload))]), {
        method: path === "/api/a2a" ? "POST" : "GET",
        headers: { "content-type": "application/json", "a2a-version": "1.0" },
        url: path, socket: { remoteAddress: "visitor" },
      });
      let status = 0, body;
      await app(req, {
        setHeader() {},
        writeHead(code: number) { status = code; },
        end(text: string | Buffer) { body = typeof text === "string" ? JSON.parse(text) : text.toString("utf8"); },
      });
      return { status, body };
    }
    return { fetcher, call };
  }

  it("discovers a public service, matches its budget and rejects a changed quote even within budget", async () => {
    const { call, fetcher } = fixture();
    const shop = "https://shop.example/merchant/";
    const body = readFileSync(new URL("../public/merchant/index.html", import.meta.url), "utf8");
    fetcher.mockResolvedValue({ ...ok, body });
    const data = async (text: string) => {
      const result = await call(request(text));
      return result.body.result.message.parts[0].data;
    };
    const summary = await data(shop);
    expect(summary.commerce).toMatchObject({ identifiedSeller: true, routes: 2, offers: 2 });
    expect(JSON.stringify(summary)).not.toContain("Spoke Dubai");
    const listing = await data("discover " + shop);
    expect(listing.seller).toBe("Spoke Dubai");
    expect(listing.offers.map(o => o.name)).toEqual(["Bike tune-up", "Flat repair"]);
    expect(listing.offers[0].url).toBeUndefined();
    const ask = "AED 200 " + shop + " Bike tune-up";
    const quote = await data("match " + ask);
    expect(quote).toMatchObject({ decision: "review", offer: {
      price: "180.00", currency: "AED", url: shop + "#tune-up", terms: shop + "#terms",
    } });
    const recheck = "recheck " + quote.fingerprint + " " + ask;
    expect(await data(recheck)).toEqual(quote);
    for (const edited of [
      body.replaceAll("180", "190"),
      body.replaceAll("lubricate the chain", "inspect the chain"),
      body.replace("Cancel free", "Cancellation fee applies"),
      body.replaceAll("/merchant/#terms", "/terms/v2"),
      body.replaceAll("/merchant/#tune-up", "/book/tune-up"),
      body.replaceAll("Spoke Dubai", "New Spoke Dubai"),
    ]) {
      fetcher.mockResolvedValueOnce({ ...ok, body: edited });
      const stopped = await data(recheck);
      expect(stopped).toMatchObject({ decision: "stop", reason: expect.stringContaining("changed") });
      expect(stopped.offer).toBeUndefined();
    }
    for (const ask of ["AED 179.99 " + shop + " Bike tune-up", "EUR 200 " + shop + " Bike tune-up", "AED 100 " + shop + " Bike"]) {
      const stopped = await data("match " + ask);
      expect(stopped.decision).toBe("stop");
      expect(stopped.offer).toBeUndefined();
    }
    const text = await call(configured("match " + ask, textOnly));
    expect(text.body.result.message.parts).toEqual([{ text: expect.stringContaining(quote.fingerprint) }]);
    expect(fetcher.mock.calls.every(([url]) => url.href === shop)).toBe(true);
  });

  it("shows our own request-for-quote link without treating it as a purchasable fixed price", async () => {
    const { call, fetcher } = fixture();
    fetcher.mockResolvedValue({ ...ok, body: form });
    const data = (await call(request("discover https://shop.example/"))).body.result.message.parts[0].data;
    expect(data.offers[0]).toMatchObject({ price: null, action: "quote", quoteUrl: "https://shop.example/request/", terms: "https://shop.example/service-terms/" });
    const budget = await call(request("match AED 12000 https://shop.example/ Forward deployed engineering"));
    expect(budget.body.result.message.parts[0].data.decision).toBe("stop");
  });

  it("serves separate, public quote and scope pages at the destinations listed on the homepage", async () => {
    const { call, fetcher } = fixture();
    const paths = ["/request/", "/service-terms/"];
    const home = new JSDOM(form).window.document;
    expect([...home.querySelectorAll("[data-offer-id=engineering] a")].map(link => link.getAttribute("href"))).toEqual(paths);
    const docs = [];
    for (const path of paths) {
      const result = await call(null, path);
      expect(result.status).toBe(200);
      docs.push(new JSDOM(result.body).window.document);
    }
    const [requestPage, termsPage] = docs;
    expect(requestPage.querySelector("h1").textContent).toBe("Request a quote");
    expect(termsPage.querySelector("h1").textContent).toBe("Service terms");
    expect(termsPage.querySelector('a[href="/request/"]')).not.toBeNull();
    expect(requestPage.querySelector('a[href="https://stellarfirm.ai/book-a-demo"]')).not.toBeNull();
    const drafts = [...requestPage.querySelectorAll('a[href^="mailto:"]')].map(link => new URL(link.href));
    expect(drafts).toHaveLength(2);
    expect(new Set(drafts.map(link => link.searchParams.get("subject"))).size).toBe(2);
    expect(drafts.every(link => link.pathname === "hey@stellarfirm.ai")).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps the buyer commands inside the same privacy, validation and quota rules", async () => {
    const { call, fetcher } = fixture();
    for (const invalid of ["match AED -1 " + page + " Bike", "match AED 1e5 " + page + " Bike",
      "discover https://localhost/", "discover " + page + "?t=private", "recheck bad AED 20 " + page + " Bike"]) {
      expect((await call(request(invalid))).body.error.code).toBe(-32602);
    }
    expect(fetcher).not.toHaveBeenCalled();
    for (const cmd of ["discover " + page, "match AED 20 " + page + " Bike"]) {
      fetcher.mockResolvedValueOnce({ ...ok, privateResponse: true });
      expect((await call(request(cmd))).body.error.code).toBe(-32602);
      fetcher.mockResolvedValueOnce({ ...ok, body: '<meta name="robots" content="noindex">' + html });
      expect((await call(request(cmd))).body.error.code).toBe(-32602);
    }
  });

  it("checks packaged examples with the same parser and never fetches a simulated target", async () => {
    const { call, fetcher } = fixture();
    const sample = await call(null, "/api/example");
    const raised = await call(null, "/api/example?scenario=increase");
    expect(sample.body.commerce.offers[0]).toMatchObject({ price: "180.00", blockers: [] });
    expect(raised.body.commerce.offers[0]).toMatchObject({ price: "210.00", blockers: [] });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("advertises both skills and supports anonymous text execution", () => {
    const raw = readFileSync(new URL("../public/.well-known/agent-card.json", import.meta.url), "utf8");
    const card = JSON.parse(raw);
    expect(card.defaultInputModes).toEqual(["text/plain"]);
    expect(card.defaultOutputModes).toEqual(expect.arrayContaining(["text/plain", "application/json"]));
    expect(card.skills.map(skill => skill.id)).toEqual(["get_agent_ready_plan", "review_public_page"]);
    expect(validateAgentCard(new URL(card.supportedInterfaces[0].url).origin, raw)).toMatchObject({
      valid: true, compatible: true,
    });
  });

  it("answers only bounded greetings and never fetches a page for a connection test", async () => {
    const { call, fetcher } = fixture();
    for (const text of ["hello", connectionTest]) {
      const { body } = await call(configured(text, textOnly));
      expect(body.result.message.parts).toEqual([{ text: "Hello from Agent Ready." }]);
    }
    expect((await call(request("HELLO"))).body.result.message.parts).toEqual([
      { data: { name: "Agent Ready", status: "ok" } }, { text: "Hello from Agent Ready." },
    ]);
    for (const text of ["hello " + page, "hello, publish my site", connectionTest + " Buy something."]) {
      expect((await call(configured(text, textOnly))).body).toHaveProperty("error.code", -32602);
    }
    const attachment = configured("hello", textOnly);
    Object.assign(attachment.params.message.parts[0]!, { raw: "YQ==" });
    expect((await call(attachment)).body).toHaveProperty("error.code", -32602);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("respects text-only clients for both skills and includes each individual check", async () => {
    const { call, fetcher } = fixture();
    const plan = await call(configured("services", textOnly));
    expect(plan.body.result.message.parts).toEqual([{ text: expect.stringContaining("/workshop/?topic=services") }]);
    expect(fetcher).not.toHaveBeenCalled();
    fetcher.mockResolvedValueOnce({ ...ok, body: html.replace("<h1>Gifts</h1>", "") });
    const review = await call(configured(page, textOnly));
    const parts = review.body.result.message.parts;
    expect(parts).toEqual([{ text: expect.any(String) }]);
    expect(parts[0].text.split("\n").filter((line: string) => /^(PASS|FAIL) /.test(line))).toEqual([
      "PASS Page title", "PASS Page summary", "FAIL Main heading", "PASS Readable text",
      "PASS Links", "PASS Canonical address", "PASS Structured data",
    ]);
    expect(parts[0].text).toContain("Use one H1");
    expect(parts[0].text).toContain("send the same URL again");
    expect(parts[0].text).not.toContain("Private fixture text");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("negotiates JSON alone and keeps data first when both formats are accepted", async () => {
    const { call } = fixture();
    for (const text of ["hello", "general", page]) {
      const { body } = await call(configured(text, { acceptedOutputModes: ["application/json"] }));
      expect(body.result.message.parts).toEqual([{ data: expect.any(Object) }]);
    }
    for (const configuration of [{}, { acceptedOutputModes: ["text/plain", "application/json"] }]) {
      const { body } = await call(configured("catalog", configuration));
      expect(body.result.message.parts).toEqual([{ data: expect.any(Object) }, { text: expect.any(String) }]);
    }
    const mixed = await call(configured(page, { acceptedOutputModes: ["image/png", "text/plain"] }));
    expect(mixed.body.result.message.parts).toEqual([{ text: expect.any(String) }]);
  });

  it("declines malformed or unsupported output modes before starting a scan", async () => {
    const { call, fetcher } = fixture();
    for (const configuration of [null, [], false, { acceptedOutputModes: "text/plain" },
      { acceptedOutputModes: [] }, { acceptedOutputModes: ["text/plain", 5] }, { acceptedOutputModes: [""] }]) {
      expect((await call(configured(page, configuration))).body).toHaveProperty("error.code", -32602);
    }
    for (const text of ["hello", "catalog", page]) {
      const { body } = await call(configured(text, { acceptedOutputModes: ["image/png"] }));
      expect(body).toHaveProperty("error.code", -32005);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("suggests one correction and reviews the changed page afresh without loading linked files", async () => {
    const { call, fetcher } = fixture();
    fetcher.mockResolvedValueOnce({ ...ok, body: html.replace("<h1>Gifts</h1>", "") });
    const { status, body } = await call(request(page));
    expect(status).toBe(200);
    expect(body).toMatchObject({ jsonrpc: "2.0", id: 1, result: { message: { role: "ROLE_AGENT" } } });
    const [report, plain] = body.result.message.parts;
    expect(report.data).toMatchObject({
      url: page, reason: expect.stringContaining("6 of 7"), correction: expect.stringContaining("Use one H1"),
      retest: expect.stringContaining("Main heading"), scope: expect.stringContaining("initial HTML"),
    });
    expect(report.data.evidence).toContainEqual({ label: "Main heading", pass: false });
    expect(plain.text).toContain(report.data.correction);
    expect(plain.text).toContain(report.data.retest);
    expect(JSON.stringify(body)).not.toContain("Private fixture text");
    const repeat = await call(request(page));
    const [again, summary] = repeat.body.result.message.parts;
    expect(again.data).toMatchObject({ correction: null, reason: expect.stringContaining("All 7 static checks") });
    expect(summary.text).toContain("cannot verify assistant answers");
    expect(fetcher.mock.calls.map(([url]) => url.href)).toEqual([page, page]);
  });

  it("rejects attachments, files, unsupported requests and invalid addresses without fetching", async () => {
    const { call, fetcher } = fixture();
    for (const text of [
      "http://shop.example", "https://localhost", "https://127.0.0.1", "https://admin:pw@shop.example/",
      page + "?token=secret", page + "#id", page + ".js", page + ".zip", page + " " + page, "inspect " + page,
    ]) expect((await call(request(text))).body).toHaveProperty("error.code", -32602);
    for (const extra of [{ file: {} }, { url: page }, { raw: "text" }, { data: {} }, { mediaType: "text/html" }]) {
      const mixed = request(page);
      Object.assign(mixed.params.message.parts[0], extra);
      expect((await call(mixed)).body).toHaveProperty("error.code", -32602);
    }
    const multiple = request(page);
    multiple.params.message.parts.push({ text: "catalog" });
    expect((await call(multiple)).body).toHaveProperty("error.code", -32602);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("honours redirect boundaries and withholds private, non-HTML or unavailable pages", async () => {
    const { call, fetcher } = fixture();
    for (const change of [
      { redirect: "https://elsewhere.example/" }, { redirect: "/assets/code.js" },
      { privateResponse: true }, { body: '<meta name="robots" content="noindex">' },
      { contentType: "application/json" }, { status: 404 },
    ]) {
      fetcher.mockResolvedValueOnce({ ...ok, ...change });
      const { body } = await call(request(page));
      expect(body).toHaveProperty("error.code", -32602);
      expect(body).not.toHaveProperty("result");
    }
    expect(fetcher).toHaveBeenCalledTimes(6);
  });

  it("shares the browser scan limit and keeps topic checklists independent", async () => {
    const { call, fetcher } = fixture();
    const browserPath = "/api/scan?url=" + encodeURIComponent(page);
    for (let i = 1; i < LIMITS.scanPerClient.limit; i++)
      expect((await call({}, browserPath)).status).toBe(200);
    expect((await call(request(page))).status).toBe(200);
    const count = fetcher.mock.calls.length;
    expect((await call({}, browserPath)).status).toBe(429);
    expect((await call(request(page))).status).toBe(429);
    expect((await call(request("catalog"))).body.result.message.parts[0].data.topic).toBe("catalog");
    expect(fetcher).toHaveBeenCalledTimes(count);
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
      if (path === "/api/site-scan") return new Response(JSON.stringify({ type: "result", report: {
        checkedAt: new Date().toISOString(), pages: [{ url: report.scan.url, status: "checked", offers: 0, evidence: [] }],
        findings: [], more: 0, analysis: "rules",
      } }) + "\n");
      if (path.startsWith("/api/scan?")) return Response.json({ ...report, scan: { ...report.scan, ...overrides } });
      if (path !== "/api/generate") throw new Error("Unexpected request");
      selections.push(JSON.parse(String(options.body)));
      return responses.shift();
    });
    await import("../public/app.js");
    const find = (selector: string) => window.document.querySelector(selector);
    find("#url").value = report.scan.url;
    find("#scan-form").requestSubmit();
    await vi.waitFor(() => expect(find("#site-pages button")).toBeTruthy());
    find("#site-pages button").click();
    await vi.waitFor(() => expect(find("#report").hidden).toBe(false));
    return { find, selections };
  }

  it("tests a budget on a scanned service and clears the decision when the buyer selects another offer", async () => {
    const { inspectCommerce } = await import("./commerce.js");
    const html = readFileSync(new URL("../public/merchant/index.html", import.meta.url), "utf8");
    const commerce = inspectCommerce(html, "https://shop.example/merchant/");
    const { find } = await load([], { commerce });
    expect(find("#budget-test").hidden).toBe(false);
    find("#budget").value = "150";
    find("#budget-form").requestSubmit();
    expect(find("#budget-result").textContent).toContain("Buyer stopped");
    find("#budget").value = "200";
    find("#budget-form").requestSubmit();
    expect(find("#budget-result").textContent).toContain("Ready for review");
    const select = find("#service-choice");
    select.selectedIndex = 1;
    select.dispatchEvent(new select.ownerDocument.defaultView.Event("change"));
    expect(find("#budget-result").textContent).toBe("");
    expect(find("#budget").value).toBe("");
  });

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
