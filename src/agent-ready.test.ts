import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { createApp, createLimiter } from "./server.js";
import { isPublicAddress } from "./fetcher.js";
import type { FetchResult, Fetcher } from "./fetcher.js";
import {
  cleanTools,
  fenced,
  generateArtifact,
  type GenerateEvent,
  generateAll,
  type Model,
  normalizeCard,
  planMarkdown,
  renderWebmcp,
  suggestedArtifacts,
} from "./generate.js";
import { validateAgentCard } from "./core/card.js";
import { stellarFirmLinks } from "./listing.js";
import { streamChat } from "./nexus.js";
import { blockedAgents, scanWebsite, webmcpToolsIn } from "./scan.js";

const origin = "https://studio.example";

function site(files: Record<string, Partial<FetchResult>>): Fetcher {
  return async (url) => {
    const file = files[url.pathname];
    if (!file) return { status: 404, contentType: "text/plain", body: "", privateResponse: false };
    return { status: 200, contentType: "text/html", body: "", privateResponse: false, ...file };
  };
}

const page = `<!doctype html><html><head><title>Studio</title>
<meta name="description" content="Design studio for small shops.">
<link rel="canonical" href="https://studio.example/">
<script type="application/ld+json">{"@type":"Organization","name":"Studio"}</script>
</head><body><main><h1>Studio</h1>
<p>${"We design shop websites and catalogues for independent retailers. ".repeat(4)}</p>
<a href="/work">Our work</a> <a href="/contact">Contact</a> <a href="https://other.example/">Elsewhere</a>
<form action="/search" toolname="search_work"><input name="q"></form>
<script src="/app.js"></script>
</main></body></html>`;

describe("public addresses", () => {
  it("refuses private, loopback and mapped addresses", () => {
    for (const address of ["10.0.0.1", "127.0.0.1", "169.254.169.254", "192.168.1.4", "::1", "fd00::1", "::ffff:127.0.0.1", "not-an-ip"]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
    expect(isPublicAddress("93.184.216.34")).toBe(true);
    expect(isPublicAddress("2606:4700::1111")).toBe(true);
  });
});

describe("robots.txt", () => {
  it("finds AI agents shut out of the site", () => {
    const robots = "User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nDisallow: /admin\n";
    expect(blockedAgents(robots)).toEqual(["GPTBot"]);
    expect(blockedAgents("User-agent: *\nDisallow: /\n")).toContain("ClaudeBot");
    expect(blockedAgents("User-agent: *\nDisallow: /\n\nUser-agent: ClaudeBot\nAllow: /\n")).not.toContain("ClaudeBot");
  });
});

describe("WebMCP detection", () => {
  it("names tools a script registers", () => {
    const script = 'document.modelContext.registerTool({ name: "find_order", execute() {} })';
    expect(webmcpToolsIn(script)).toEqual(["find_order"]);
    expect(webmcpToolsIn("console.log('hi')")).toEqual([]);
  });

  it("counts named source declarations only, including exported lookup scripts", () => {
    expect(webmcpToolsIn(renderWebmcp(origin, []))).toEqual([]);
    expect(webmcpToolsIn("const name = 'x'; if (navigator.modelContext?.registerTool) {}")).toEqual([]);
    expect(webmcpToolsIn("document.modelContext.registerTool({})")).toEqual([]);
    const tools = cleanTools([{ name: "read_work", description: "Read.", kind: "read_page", path: "/work" }]);
    expect(webmcpToolsIn(renderWebmcp(origin, tools))).toEqual(["read_work"]);
    expect(webmcpToolsIn('document.modelContext.provideContext({tools:[{name:"read_work"}]})')).toEqual(["read_work"]);
    expect(webmcpToolsIn('const tool=lookupTool("list_items",[]); document.modelContext.registerTool(tool)')).toEqual(["list_items"]);
  });
});

const card = {
  name: "Studio helper", description: "Answers questions about the studio.", version: "1.0.0",
  capabilities: {}, defaultInputModes: ["text/plain"], defaultOutputModes: ["application/json"],
  supportedInterfaces: [{ url: origin + "/api/a2a", protocolBinding: "JSONRPC", protocolVersion: "1.0" }],
  skills: [{ id: "ask", name: "Ask", description: "Ask about the studio.", tags: ["studio"] }],
};

describe("scanWebsite", () => {
  it("scores a site and collects the facts generators need", async () => {
    const result = await scanWebsite(
      "studio.example",
      site({
        "/": { body: page },
        "/robots.txt": { body: "User-agent: *\nAllow: /\n", contentType: "text/plain" },
        "/sitemap.xml": { body: "<urlset></urlset>" },
        "/app.js": { body: 'navigator.modelContext.registerTool({name:"list_work"})' },
      }),
      () => 0,
    );
    if ("error" in result) throw new Error(result.error);
    expect(result.origin).toBe(origin);
    expect(result.sections.map((section) => section.id)).toEqual(["page", "discovery", "a2a", "webmcp"]);
    expect(result.sections[0]?.score).toBe(100);
    expect(result.site.links.map((link) => link.text)).toEqual(["Our work", "Contact"]);
    expect(result.site.webmcpTools).toEqual(expect.arrayContaining(["search_work", "list_work"]));
    expect(result.site.agentCard).toBeNull();
    const a2a = result.sections[2];
    expect(a2a?.score).toBe(0);
    expect(planMarkdown(result)).toContain("Agent Card published");
    expect(suggestedArtifacts(result)).toEqual(["llms"]);
  });

  it("reports JSON declarations separately from live checks without sending tasks", async () => {
    const read = vi.fn(site({
      "/": { body: page },
      "/.well-known/agent-card.json": { body: JSON.stringify(card) },
      "/llms.txt": { body: "# Studio" },
    }));
    const scan = await scanWebsite(origin, read);
    if ("error" in scan) throw new Error(scan.error);
    expect(suggestedArtifacts(scan)).toEqual([]);
    const checks = scan.sections.flatMap((section) => section.checks);
    expect(checks.find((check) => check.id === "card-modes")?.detail).toContain("application/json");
    expect(checks.find((check) => check.id === "card-tasks")).toMatchObject({ status: "untested", pass: false });
    expect(checks.find((check) => check.id === "webmcp-call")).toMatchObject({ status: "untested", pass: false });
    expect(read.mock.calls.map(([url]) => url.pathname)).not.toContain("/api/a2a");
    expect(planMarkdown(scan)).toContain("Live A2A task untested.");
  });

  it("ignores an HTML answer at the Agent Card address", async () => {
    const result = await scanWebsite(
      origin,
      site({ "/": { body: page }, "/.well-known/agent-card.json": { body: page } }),
    );
    if ("error" in result) throw new Error(result.error);
    expect(result.site.agentCard).toBeNull();
  });

  it("uses only observed GET search fields and omits query-bearing or credentialed links", async () => {
    const body = page + '<form action="/search" method="post"><input type="search" name="postParam"></form>' +
      '<a href="/private?sig=example">Signed URL</a><a href="https://guest@studio.example/home">User</a>';
    const scan = await scanWebsite(origin, site({ "/": { body } }));
    if ("error" in scan) throw new Error(scan.error);
    expect(scan.site.searchFields).toEqual([{ path: "/search", param: "q" }]);
    expect(scan.site.links.map((link) => link.text)).toEqual(["Our work", "Contact"]);
    const tools = ["q", "postParam", "guessed"].map((param) => ({
      name: "search_" + param.toLowerCase(), description: "Search the site.", kind: "search", path: "/search", param,
    }));
    const events: GenerateEvent[] = [];
    await generateArtifact("webmcp", scan, async function* () {
      yield { type: "text", text: JSON.stringify({ tools }) };
    }, (event) => events.push(event));
    const file = events.find((event) => event.type === "file");
    expect(file?.ok).toBe(true);
    expect(webmcpToolsIn(file?.content ?? "")).toEqual(["search_q"]);
  });

  it("rejects private and malformed addresses before fetching", async () => {
    const result = await scanWebsite("http://localhost:3000", site({}));
    expect(result).toHaveProperty("error");
  });
});

describe("generators", () => {
  it("reads the first fenced block", () => {
    expect(fenced('Here:\n```json\n{"a":1}\n```\nbye')).toBe('{"a":1}');
    expect(fenced("# Title")).toBe("# Title");
  });

  it("keeps only safe, same-site tool specs", () => {
    const tools = cleanTools({
      tools: [
        { name: "read_pricing", description: "Read pricing.", kind: "read_page", path: "/pricing" },
        { name: "search_site", description: "Search.", kind: "search", path: "/search", param: "q" },
        { name: "evil", description: "x", kind: "read_page", path: "//attacker.example" },
        { name: "Bad Name", description: "x", kind: "open_page", path: "/" },
        { name: "navigate", description: "x", kind: "open_page", path: "/pricing" },
        { name: "delete_all", description: "x", kind: "post", path: "/api" },
      ],
    });
    expect(tools.map((tool) => tool.name)).toEqual(["read_pricing", "search_site"]);
    const code = renderWebmcp(origin, tools);
    expect(code).toContain("registerTool");
    expect(code).toContain('"read_pricing"');
    expect(code).not.toContain("attacker");
  });

  it("checks the summary heading and inline link destinations against observed URLs", async () => {
    const scan = await scanWebsite(origin, site({ "/": { body: page } }));
    if ("error" in scan) throw new Error(scan.error);
    for (const [text, ok] of [
      ["", false], ["{}", false], ["# Studio\n[Wrong](https://studio.example/fake)", false],
      ["# Studio\n[Work](https://studio.example/work)", true],
    ] as const) {
      const events: GenerateEvent[] = [];
      await generateArtifact("llms", scan, async function* () {
        yield { type: "text", text };
      }, (event) => events.push(event));
      expect(events.find((event) => event.type === "file")?.ok).toBe(ok);
    }
  });

  it("normalizes a draft card into one the A2A validator accepts", () => {
    const card = normalizeCard(
      {
        name: "Studio helper",
        description: "Answers questions about the studio's work.",
        skills: [{ id: "Ask Work", name: "Ask", description: "Ask about work.", tags: ["design"] }],
      },
      origin,
    );
    const result = validateAgentCard(origin, JSON.stringify(card));
    expect(result.valid).toBe(true);
    expect(result.compatible).toBe(true);
  });

  it("preserves access rules and rejects a different origin instead of replacing its URL", () => {
    const guarded = { ...card, security: [{ key: [] }], securitySchemes: { key: { type: "apiKey" } } };
    expect(normalizeCard(guarded, origin)).toEqual(guarded);
    const other = normalizeCard(guarded, "https://other.example");
    expect(validateAgentCard("https://other.example", JSON.stringify(other)).valid).toBe(false);
  });

  it("repairs only missing text and never sends the original card to a model", async () => {
    const guarded = { ...card, name: "", securityRequirements: [{ key: [] }], securitySchemes: { key: { name: "SpecialKey" } } };
    const scan = await scanWebsite(origin, site({
      "/": { body: page }, "/.well-known/agent-card.json": { body: JSON.stringify(guarded) },
    }));
    if ("error" in scan) throw new Error(scan.error);
    const model: Model = async function* (messages) {
      expect(JSON.stringify(messages)).not.toContain("SpecialKey");
      yield { type: "text", text: JSON.stringify({ name: "Studio", securityRequirements: [], description: "Override" }) };
    };
    const events: GenerateEvent[] = [];
    await generateArtifact("agent-card", scan, model, (event) => events.push(event));
    const file = events.find((event) => event.type === "file");
    expect(file?.ok).toBe(true);
    expect(JSON.parse(file?.content ?? "{}")).toEqual({ ...guarded, name: "Studio" });
  });

  it("does not ask a model to change a signed card or guess invalid transport", async () => {
    const model = vi.fn(async function* () { yield { type: "text" as const, text: "{}" }; });
    for (const invalid of [{ ...card, name: "", signatures: [{}] }, { ...card, supportedInterfaces: [] }]) {
      const scan = await scanWebsite(origin, site({
        "/": { body: page }, "/.well-known/agent-card.json": { body: JSON.stringify(invalid) },
      }));
      if ("error" in scan) throw new Error(scan.error);
      const events: GenerateEvent[] = [];
      await generateArtifact("agent-card", scan, model, (event) => events.push(event));
      expect(events.map((event) => event.type)).toEqual(["error"]);
    }
    expect(model).not.toHaveBeenCalled();
  });

  it("streams every artifact and repairs a broken card once", async () => {
    const scan = await scanWebsite(origin, site({ "/": { body: page } }));
    if ("error" in scan) throw new Error(scan.error);
    let cardCalls = 0;
    const model: Model = async function* (messages) {
      const ask = messages[1]?.content ?? "";
      let text = "";
      if (ask.includes("llms.txt")) text = "```markdown\n# Studio\n\n> Shop websites.\n```";
      else if (ask.includes("Agent Card")) {
        cardCalls++;
        text =
          cardCalls === 1
            ? "```json\n{\"name\":\"Studio\"}\n```"
            : '```json\n{"name":"Studio","description":"Shop design help.","skills":[{"id":"ask","name":"Ask","description":"Ask.","tags":[]}]}\n```';
      } else if (ask.includes("WebMCP")) {
        text = '```json\n{"tools":[{"name":"read_work","description":"Read the work page.","kind":"read_page","path":"/work"}]}\n```';
      } else {
        text = '```json\n{"name":"Studio design","summary":"Shop sites.","whatToSend":"Your shop link.","whatYouGet":"A design brief.","tags":["design"],"kind":"webmcp"}\n```';
      }
      yield { type: "text", text };
      yield { type: "done", model: "accounts/fireworks/models/test", inputTokens: 10, outputTokens: 20, firstTokenMs: 5, totalMs: 50 };
    };
    const events: GenerateEvent[] = [];
    await generateAll(scan, model, (event) => events.push(event), ["agent-card", "webmcp", "llms", "listing"]);
    const files = events.filter((event) => event.type === "file");
    expect(files.map((file) => file.path).sort()).toEqual([
      "agent-card.template.json",
      "listing.md",
      "llms.txt",
      "webmcp-tools.js",
    ]);
    expect(files.every((file) => file.ok)).toBe(true);
    const template = files.find((file) => file.artifact === "agent-card");
    expect(template?.content).toContain("https://agent.example/a2a");
    expect(template?.content).not.toContain(origin + "/a2a");
    expect(template?.notes[0]).toContain("Retried once");
    expect(cardCalls).toBe(2);
    const listing = files.find((file) => file.path === "listing.md");
    const links = stellarFirmLinks(origin, null);
    expect(listing?.content).toContain(`[StellarFirm Marketplace](${links.marketplace})`);
    const plan = planMarkdown(scan);
    expect(plan).toContain(`[Book a StellarFirm demo](${links.setup})`);
    expect(plan).toContain(`[browse the StellarFirm Marketplace](${links.marketplace})`);
  });
});

describe("StellarFirm links", () => {
  it("uses public destinations without forwarding the scanned site or agent card", () => {
    const marketplace = "https://stellarfirm.ai/marketplace";
    for (const cardUrl of [null, `${origin}/.well-known/agent-card.json`]) {
      expect(stellarFirmLinks(origin, cardUrl, {})).toEqual({
        list: marketplace,
        import: marketplace,
        marketplace,
        setup: "https://stellarfirm.ai/book-a-demo",
      });
    }
  });

  it("keeps the public paths on staging and ignores an override with a private path", () => {
    const staging = stellarFirmLinks(origin, null, { STELLARFIRM_URL: "https://staging.example" });
    expect(staging.list).toBe("https://staging.example/marketplace");
    expect(staging.setup).toBe("https://staging.example/book-a-demo");
    const invalid = stellarFirmLinks(origin, null, { STELLARFIRM_URL: "https://staging.example/app" });
    expect(invalid).toEqual(stellarFirmLinks(origin, null, {}));
  });
});

describe("Nexus stream", () => {
  it("parses OpenAI-style server-sent events and reports the serving model", async () => {
    const sse = [
      'data: {"model":"accounts/fireworks/models/kimi-k3","choices":[{"delta":{"content":"Hel"}}]}',
      'data: {"choices":[{"delta":{"content":"lo"}}]}',
      'data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":2}}',
      "data: [DONE]",
      "",
    ].join("\n\n");
    let sent: { url: string; body: Record<string, unknown> } | null = null;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(String(init.body)) };
      return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    let clock = 0;
    const events = [];
    for await (const event of streamChat(
      { apiKey: "fw_test", fetch: fakeFetch, now: () => (clock += 10) },
      [{ role: "user", content: "hi" }],
    )) {
      events.push(event);
    }
    expect(sent).toMatchObject({
      url: "https://api.fireworks.ai/inference/v1/chat/completions",
      body: { model: "auto", stream: true },
    });
    expect(events.filter((event) => event.type === "text").map((event) => (event as { text: string }).text).join("")).toBe("Hello");
    expect(events.at(-1)).toMatchObject({ type: "done", model: "accounts/fireworks/models/kimi-k3", outputTokens: 2 });
  });

  it("surfaces an error answer", async () => {
    const fakeFetch = (async () => new Response("no key", { status: 401 })) as unknown as typeof fetch;
    const stream = streamChat({ apiKey: "x", fetch: fakeFetch }, []);
    await expect(stream.next()).rejects.toThrow("401");
  });
});

describe("limiter", () => {
  it("blocks even the first request with a zero budget", () => {
    const allow = createLimiter({ hour: { limit: 0, windowMs: 3_600_000 } });
    expect(allow("hour", "all")).toBe(false);
  });
  it("keeps an active visitor blocked when the map passes its cap", () => {
    const allow = createLimiter({ scan: { limit: 2, windowMs: 10 * 60_000 } });
    const now = 1_000_000;
    for (let i = 0; i < 50_000; i++) expect(allow("scan", `other-${i}`, now)).toBe(true);
    expect(allow("scan", "active", now)).toBe(true);
    expect(allow("scan", "active", now)).toBe(true);
    // More visitors push the map over its cap, but the active window survives.
    for (let i = 0; i < 100; i++) expect(allow("scan", `more-${i}`, now)).toBe(true);
    expect(allow("scan", "active", now)).toBe(false);
  });
});

describe("spend guard", () => {
  // A failing Nexus: nothing is cached, so every request counts.
  let calls = 0;
  const nexusFetch = (async () => {
    calls++;
    return new Response("busy", { status: 503 });
  }) as unknown as typeof fetch;

  async function call(
    app: ReturnType<typeof createApp>,
    payload: string,
    ip: string,
    headers: Record<string, string> = {},
    path = "/api/generate",
  ) {
    const request = Readable.from([Buffer.from(payload)]) as unknown as IncomingMessage;
    Object.assign(request, { method: path === "/api/generate" ? "POST" : "GET", url: path, headers, socket: { remoteAddress: ip } });
    let status = 0;
    const written: string[] = [];
    const response = Object.assign(new EventEmitter(), {
      headersSent: false,
      writableEnded: false,
      setHeader() {},
      writeHead(code: number) {
        status = code;
        this.headersSent = true;
      },
      write(chunk: string) {
        written.push(String(chunk));
      },
      end(chunk?: string) {
        if (chunk) written.push(String(chunk));
        this.writableEnded = true;
        this.emit("close");
      },
    }) as unknown as ServerResponse;
    await app(request, response);
    return { status, written };
  }

  async function generate(
    app: ReturnType<typeof createApp>,
    ip: string,
    only: string[] = ["llms"],
    headers: Record<string, string> = {},
  ) {
    return (await call(app, JSON.stringify({ url: origin, only }), ip, headers)).status;
  }

  /** The SSE events a response wrote, in order. */
  function events(written: readonly string[]) {
    return written
      .filter((chunk) => chunk.startsWith("data: "))
      .map((chunk) => JSON.parse(chunk.slice("data: ".length)) as Record<string, unknown>);
  }

  function withModel(fetcher: Fetcher, answer: (attempt: number) => string) {
    let paid = 0;
    const fetch = vi.fn(async () => {
      const content = answer(++paid);
      const delta = JSON.stringify({ choices: [{ delta: { content } }] });
      return new Response(`data: ${delta}\n\ndata: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    });
    return { app: createApp({ fetcher, nexus: { apiKey: "test", fetch } }), fetch };
  }

  it("serves the local workshop entry point and modules", async () => {
    const app = createApp({ nexus: null });
    for (const path of ["/workshop/", "/workshop/core.js", "/workshop/workshop.js", "/workshop/workshop.css"]) {
      const result = await call(app, "", "1", {}, path);
      expect(result.status, path).toBe(200);
      expect(result.written.join("").trim().length).toBeGreaterThan(0);
    }
  });

  it("rejects empty or unknown selections without fetching the site or billing any calls", async () => {
    const read = vi.fn(site({ "/": { body: page } }));
    const { app, fetch } = withModel(read, () => "# Studio");
    for (const only of [[], ["bad"], ["llms", "bad"], null, "llms"]) {
      expect((await call(app, JSON.stringify({ url: origin, only }), "1")).status).toBe(400);
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    const result = await call(app, JSON.stringify({ url: origin }), "1");
    expect(events(result.written).filter((event) => event.type === "file").map((event) => event.artifact)).toEqual(["llms"]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keys drafts by normalized page, not just domain", async () => {
    const { app, fetch } = withModel(site({ "/one": { body: page }, "/two": { body: page } }), (i) => "# Draft " + i);
    for (const [url, expected] of [["studio.example/one", "1"], [origin + "/one", "1"], [origin + "/two", "2"]]) {
      const result = await call(app, JSON.stringify({ url, only: ["llms"] }), "1");
      expect(events(result.written).find((event) => event.type === "file")?.content).toBe(`# Draft ${expected}\n`);
    }
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("checks reviewed evidence for drift and invalidates earlier drafts after a change", async () => {
    const source = { body: page };
    const { app, fetch } = withModel(site({ "/": source }), (i) => "# Draft " + i);
    const read = async () => {
      const result = await call(app, "", "1", {}, "/api/scan?url=studio.example&refresh=1");
      return JSON.parse(result.written.join("")).scan.evidenceHash;
    };
    const run = async (evidenceHash: string) => call(app, JSON.stringify({ url: origin, only: ["llms"], evidenceHash }), "1");
    const hash = await read();
    expect((await run(hash)).status).toBe(200);
    expect((await run(hash)).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    source.body = page.replaceAll("Studio", "New studio");
    expect((await run(hash)).status).toBe(409);
    expect(fetch).toHaveBeenCalledTimes(1);
    const fresh = await read();
    expect(fresh).not.toBe(hash);
    expect((await run(fresh)).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("never caches a failed draft and rejects paths absent from the source", async () => {
    const { app, fetch } = withModel(site({ "/": { body: page } }), (i) =>
      JSON.stringify(i === 1 ? [] : [{ name: "read_work", description: "Read.", kind: "read_page", path: i === 2 ? "/invented" : "/work" }]));
    for (const ok of [false, false, true, true]) {
      const result = await call(app, JSON.stringify({ url: origin, only: ["webmcp"] }), "1");
      expect(events(result.written).find((event) => event.type === "file")?.ok).toBe(ok);
    }
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("skips both caches for redirects and nonpublic supporting files", async () => {
    for (const files of [
      { "/": { redirect: origin + "/two" }, "/two": { body: page } },
      { "/": { body: page }, "/app.js": { body: "", privateResponse: true } },
    ]) {
      const read = vi.fn(site(files));
      const { app, fetch } = withModel(read, () => "# Studio");
      expect(await generate(app, "1")).toBe(200);
      expect(await generate(app, "1")).toBe(200);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(read.mock.calls.filter(([url, opts]) => url.pathname === "/" && opts?.accept?.startsWith("text/html"))).toHaveLength(2);
    }
  });

  it("never caches private or noindex pages, or forwards them to the model", async () => {
    for (const source of [
      { body: page, privateResponse: true },
      { body: '<meta name="robots" content="noindex">' + page },
    ]) {
      const read = vi.fn(site({ "/": source }));
      const { app, fetch } = withModel(read, () => "# Studio");
      expect(await generate(app, "1")).toBe(422);
      expect(await generate(app, "1")).toBe(422);
      expect(fetch).not.toHaveBeenCalled();
      expect(read.mock.calls.filter(([url, opts]) => url.pathname === "/" && opts?.accept?.startsWith("text/html"))).toHaveLength(2);
    }
  });

  it("caps generations per visitor and for everyone together", async () => {
    const app = createApp({
      fetcher: site({ "/": { body: page } }),
      nexus: { apiKey: "fw_test", model: "auto", baseUrl: "https://api.fireworks.ai/inference/v1", fetch: nexusFetch },
      budget: { hourly: 4, daily: 100 },
    });
    expect([await generate(app, "1"), await generate(app, "1"), await generate(app, "1")]).toEqual([200, 200, 200]);
    expect(await generate(app, "1")).toBe(429);
    expect(await generate(app, "2")).toBe(200);
    // The hourly ceiling for everyone is spent.
    expect(await generate(app, "3")).toBe(429);
    expect(calls).toBe(4);
  });

  it("replays a generated site from the cache without calling Nexus again", async () => {
    let paid = 0;
    const ok = (async () => {
      paid++;
      return new Response('data: {"choices":[{"delta":{"content":"```markdown\\n# Studio\\n```"}}]}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }) as unknown as typeof fetch;
    const app = createApp({
      fetcher: site({ "/": { body: page } }),
      nexus: { apiKey: "fw_test", fetch: ok },
      budget: { hourly: 1, daily: 1 },
    });
    expect(await generate(app, "1")).toBe(200);
    expect(await generate(app, "2")).toBe(200);
    expect(paid).toBe(1);
  });

  it("replays the full file text from a compacted cache", async () => {
    let paid = 0;
    const ok = (async () => {
      paid++;
      const sse = [
        'data: {"choices":[{"delta":{"content":"```markdown\\n# Studio\\n"}}]}',
        'data: {"choices":[{"delta":{"content":"\\nShop sites.\\n```"}}]}',
        "data: [DONE]",
        "",
      ].join("\n\n");
      return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    const app = createApp({
      fetcher: site({ "/": { body: page } }),
      nexus: { apiKey: "fw_test", fetch: ok },
      budget: { hourly: 1, daily: 1 },
    });
    const payload = JSON.stringify({ url: origin, only: ["llms"] });
    expect((await call(app, payload, "1")).status).toBe(200);
    const replay = await call(app, payload, "2");
    expect(replay.status).toBe(200);
    expect(paid).toBe(1);
    const deltas = events(replay.written).filter((event) => event.type === "delta");
    expect(deltas).toHaveLength(1);
    expect(deltas[0]?.text).toContain("# Studio");
    expect(deltas[0]?.text).toContain("Shop sites.");
    const file = events(replay.written).find((event) => event.type === "file");
    expect(file?.content).toContain("# Studio");
    expect(file?.content).toContain("Shop sites.");
  });

  it("hides an unexpected error behind a generic message", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const app = createApp({
        fetcher: site({ "/": { body: page } }),
        nexus: { apiKey: "fw_test", fetch: nexusFetch },
      });
      const result = await call(app, "not json", "5");
      expect(result.status).toBe(500);
      expect(JSON.parse(result.written.join(""))).toEqual({
        error: "Something went wrong. Try again in a moment.",
      });
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("asks Nexus once for repeated artifact ids", async () => {
    let paid = 0;
    const ok = (async () => {
      paid++;
      return new Response('data: {"choices":[{"delta":{"content":"```markdown\\n# Studio\\n```"}}]}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }) as unknown as typeof fetch;
    const app = createApp({
      fetcher: site({ "/": { body: page } }),
      nexus: { apiKey: "fw_test", fetch: ok },
      budget: { hourly: 10, daily: 10 },
    });
    expect(await generate(app, "1", ["llms", "llms", "llms"])).toBe(200);
    expect(paid).toBe(1);
  });

  it("keys the client on x-real-ip when the proxy is trusted", async () => {
    const busy = (async () => new Response("busy", { status: 503 })) as unknown as typeof fetch;
    const app = createApp({
      fetcher: site({ "/": { body: page } }),
      nexus: { apiKey: "fw_test", fetch: busy },
      trustProxy: true,
      budget: { hourly: 100, daily: 100 },
    });
    const headers = { "x-real-ip": "9.9.9.9", "x-forwarded-for": "1.1.1.1" };
    expect([await generate(app, "1", ["llms"], headers), await generate(app, "1", ["llms"], headers), await generate(app, "1", ["llms"], headers)]).toEqual([200, 200, 200]);
    // A new forwarded address does not reset the cap: x-real-ip wins.
    expect(await generate(app, "1", ["llms"], { "x-real-ip": "9.9.9.9", "x-forwarded-for": "2.2.2.2" })).toBe(429);
  });
});
