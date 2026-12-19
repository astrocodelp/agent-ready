import { afterEach, describe, expect, it, vi } from "vitest";
import { publicFetch, type Fetcher, type FetchResult } from "./fetcher.js";
import { crawlSite, normalizeSiteUrl } from "./site-crawl.js";

const origin = "https://shop.example";
const home = origin + "/";
const link = (path: string, label = "Learn more") => '<a href="' + path + '">' + label + "</a>";
const html = (body: string) => ({ body, contentType: "text/html" });
const robots = (body: string) => ({ body, contentType: "text/plain" });
const redirect = (url: string) => ({ status: 301, redirect: url });
const missing = { status: 404 };
const signal = new AbortController().signal;

function fake(files: Record<string, Partial<FetchResult>> = {}, fallback?: Partial<FetchResult>) {
  const calls: string[] = [];
  let active = 0, peak = 0;
  const fetcher: Fetcher = async url => {
    calls.push(url.href);
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    const file = files[url.href] ?? files[url.pathname] ??
      (/\.(?:txt|xml)$/.test(url.pathname) ? missing : fallback ?? missing);
    return { status: 200, body: "", contentType: "text/html", privateResponse: false, ...file };
  };
  return { calls, peak: () => peak, fetcher };
}

const catalog = (count: number) => Array.from({ length: count }, (_, i) =>
  link("/products/item-" + i)).join("");

describe("free site sample", () => {
  it.each([1, 20, 21, 100, 800])("limits %i public targets, counts only eligible links and caps concurrency", async total => {
    const { fetcher, calls, peak } = fake({ "/": html("<h1>Shop</h1>" + catalog(total - 1)) }, html("<p>Item</p>"));
    const onProgress = vi.fn();
    const result = await crawlSite(home, { signal, fetcher, onProgress });
    const checked = Math.min(20, total);
    expect(result.pages).toHaveLength(checked);
    expect(result.selection).toHaveLength(checked);
    expect(result.selection[0]).toBe(home);
    expect(result.more).toBe(Math.min(500, total - 1) - (checked - 1));
    expect(result.requests).toBe(checked + 13);
    expect(result.cacheSeconds).toBe(600);
    expect(calls.filter(url => url.endsWith("robots.txt"))).toHaveLength(1);
    expect(calls.filter(url => url.endsWith("sitemap.xml"))).toHaveLength(1);
    expect(peak()).toBeLessThanOrEqual(3);
    if (total > 3) expect(peak()).toBe(3);
    expect(onProgress).toHaveBeenLastCalledWith(checked, 20);
  });

  it("includes the starting product and home, balances categories and prioritizes detail pages", async () => {
    const start = origin + "/products/item-1";
    const { fetcher } = fake({
      "/": html(link("/pricing") + link("/our-team") + catalog(60) + link("/services/tuneup")),
      "/products/item-1": html(link("/") + link("/services/tuneup#buy")),
    }, html("<p>Product</p>"));
    const result = await crawlSite(start, { signal, fetcher });
    expect(result.selection.slice(0, 4)).toEqual([start, home, origin + "/products/item-0", origin + "/services/tuneup"]);
    expect(new Set(result.selection).size).toBe(20);
    expect(result.selection).not.toContain(origin + "/pricing");
    expect(result.more).toBe(44);
  });

  it("follows relevant category navigation, deduplicates trackers and preserves different product paths", async () => {
    const { fetcher, calls } = fake({
      "/": html(link("/shop") + link("/shop?utm_source=a#news") + link("/blog") + link("/careers")),
      "/shop": html(link("/products/shoes-red?gclid=123") + link("/products/shoes-blue")),
    }, html("<p>Shoes</p>"));
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.selection).toEqual([home, origin + "/shop", origin + "/products/shoes-blue", origin + "/products/shoes-red"]);
    expect(calls.some(url => url.includes("?"))).toBe(false);
  });

  it("prioritizes commercial landing pages and marketplace offers above editorial mentions of products", async () => {
    const commercial = ["/for/companies", "/consulting", "/marketplace", "/marketplace/desk",
      "/pricing", "/products/bike", "/services/tuneup", "/furniture-studio"];
    const docs = Array.from({ length: 30 }, (_, i) => "/library/product-owner/" + i);
    const { fetcher } = fake({ "/": html([...docs, "/docs/services/managing-products", "/blog/product",
      "/app/dashboard", ...commercial].map(path => link(path)).join("")) }, html("Public"));
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.selection.slice(1, commercial.length + 1).sort()).toEqual(commercial.map(p => origin + p).sort());
    expect(result.selection).not.toContain(origin + "/app/dashboard");
  });

  it("includes a large storefront but caps metadata, HTML, and aggregate bytes independently", async () => {
    const large = 5 * 1024 * 1024;
    const { fetcher } = fake({ "/": html(catalog(25)) }, html("<p>Item</p>"));
    const limits: number[] = [];
    const result = await crawlSite(home, { signal, fetcher: async (url, opts) => {
      limits.push(opts!.maxBytes!);
      const file = await fetcher(url, opts);
      return file.status === 200 ? { ...file, body: file.body.padEnd(4_800_000) } : file;
    } });
    expect(limits.slice(0, 3)).toEqual([512 * 1024, large, 2 * 1024 * 1024]);
    expect(result.pages).toHaveLength(20);
    expect(result.bytes).toBeLessThanOrEqual(48 * 1024 * 1024);
    expect(result.bytes).toBeGreaterThan(40 * 1024 * 1024);
    expect(result.pages.some(page => page.notes?.[0]?.startsWith("Page truncated at"))).toBe(true);
    expect(result.pages.some(page => page.reason?.includes("limit"))).toBe(true);
  });

  it("uses only the stored sample for later requests", async () => {
    const { fetcher, calls } = fake({}, html(link("/products/another")));
    const selection = [home, origin + "/products/kept"];
    const result = await crawlSite(origin + "/products/new", { signal, selection, fetcher });
    expect(result.selection).toEqual(selection);
    expect(calls).toEqual([
      origin + "/robots.txt", origin + "/sitemap.xml", origin + "/llms.txt", origin + "/prompt.txt",
      origin + "/.well-known/agent-card.json", origin + "/.well-known/mcp.json",
      origin + "/.well-known/ai-catalog.json", origin + "/openapi.json",
      origin + "/.well-known/oauth-authorization-server", origin + "/.well-known/oauth-protected-resource",
      origin + "/mcp/server-card", origin + "/ask", origin + "/__agentready_missing_7f3a2c__",
      ...selection,
    ]);
    for (const bad of [[], [home, "https://elsewhere.example/"], Array(21).fill(home), [origin + "/checkout"]])
      await expect(crawlSite(home, { signal, selection: bad, fetcher })).rejects.toThrow();
    expect(calls).toHaveLength(15);
  });

  it("honors canonical links and keeps duplicate targets out of the stored sample", async () => {
    const { fetcher } = fake({
      "/": html('<link rel="canonical" href="/">' + link("/shop")),
      "/shop": html('<link rel="canonical" href="/"><h1>Shop</h1>'),
    });
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.selection).toEqual([home]);
    expect(result.pages[1]?.reason).toContain("canonical");
  });

  it("isolates unlisted entries until a public homepage or a sitemap independently lists them", async () => {
    for (const source of ["unlisted", "homepage", "sitemap"]) {
      const entry = origin + "/special";
      const { fetcher, calls } = fake({
        "/special": html(link("/special") + link("/products/related")),
        "/": html(link("/products/public") + (source === "homepage" ? link("/special") : "")),
        "/sitemap.xml": source === "sitemap" ? html("<urlset><url><loc>/special</loc></url></urlset>") : missing,
      }, html("Product"));
      const result = await crawlSite(entry, { signal, fetcher });
      expect(result.pages[0]?.url).toBe(entry);
      expect(result.entryIsPublic).toBe(source !== "unlisted");
      expect(result.selection.includes(entry)).toBe(source !== "unlisted");
      expect(result.attemptedSelection.includes(entry)).toBe(source !== "unlisted");
      expect(calls.includes(origin + "/products/related")).toBe(source !== "unlisted");
      expect(result.selection).toContain(home);
      expect(result.selection).toContain(origin + "/products/public");
    }
  });
});

describe("public URL and crawl policies", () => {
  it("accepts ordinary HTTPS addresses and rejects private, ambiguous or executable targets", () => {
    expect(normalizeSiteUrl("shop.example/products/bike?utm_source=x#offer")).toBe(origin + "/products/bike");
    for (const input of ["", "http://shop.example/", "https://user:pass@shop.example", "https://127.0.0.1",
      "https://shop.local", "https://shop.example:444", "https://shop.example/?secret=1",
      ...["/account/profile", "/my-account", "/checkout", "/login", "/cart/add", "/%6cogout", "/a%2fb",
        "/%252f", "/button.js", "/.env", "/feed.xml", "/offer?signature=s", "/a?utm_source=x&token=y"].map(path => origin + path)])
      expect(() => normalizeSiteUrl(input), input).toThrow();
  });

  it("never follows buying actions, external links, private paths, scripts, nofollow links or form actions", async () => {
    const unsafe = ["/login", "/logout", "/private", "/orders/123", "/checkout", "/cart", "/users/rider", "/buy",
      "/sign-in", "/pay", "/api/account", "/form?token=XYZ", "https://www.shop.example/something",
      "http://shop.example/services", "//other.example/", "/download.html", "/docs.pdf", "/code.sql"];
    const { fetcher, calls } = fake({
      "/": html(unsafe.map(path => link(path)).join("") + link("/get", "Buy now") +
        '<script src="/tracking.js"></script><form action="/send"></form>' +
        '<a href="/newsfeed" rel="nofollow">More</a><a href="/hidden" hidden>Hidden</a>'),
    });
    const result = await crawlSite(home, { signal, fetcher });
    expect(calls).toEqual([
      origin + "/robots.txt", home, origin + "/sitemap.xml", origin + "/llms.txt", origin + "/prompt.txt",
      origin + "/.well-known/agent-card.json", origin + "/.well-known/mcp.json",
      origin + "/.well-known/ai-catalog.json", origin + "/openapi.json",
      origin + "/.well-known/oauth-authorization-server", origin + "/.well-known/oauth-protected-resource",
      origin + "/mcp/server-card", origin + "/ask", origin + "/__agentready_missing_7f3a2c__",
    ]);
    expect(result.selection).toEqual([home]);
  });

  it("enforces robots rules without letting its cache headers expire the report", async () => {
    const { fetcher, calls } = fake({
      "/robots.txt": { ...robots("User-agent: *\nDisallow: /products/item-1$"), privateResponse: true },
      "/": html(catalog(25)),
    }, html("<p>Item</p>"));
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.selection).toHaveLength(20);
    expect(calls).not.toContain(origin + "/products/item-1");
    expect(result.cacheSeconds).toBe(600);
  });

  it("tolerates robots.txt cookies, byte marks, replacement characters and unreadable bodies", async () => {
    const body = "\uFEFFUser-agent: *\nDisallow: /products/item-1$\n\uFFFD\nnot a directive\n";
    const { fetcher, calls } = fake({
      "/robots.txt": { ...robots(body), contentType: "text/plain; charset=utf-8", privateResponse: true, cacheSeconds: 0 },
      "/": html(catalog(3)),
    }, html("<p>Item</p>"));
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.signals.robots).toBe("found");
    expect(result.selection).toHaveLength(3);
    expect(calls).not.toContain(origin + "/products/item-1");
  });

  it("allows everything when robots.txt is missing, forbidden, unreadable or unavailable, and notes failures", async () => {
    const cases: Array<[Partial<FetchResult>, string, string | null]> = [
      [{ status: 404 }, "missing", null],
      [{ status: 401 }, "missing", null],
      [{ status: 503 }, "unavailable", "HTTP 503"],
      [robots("<html>challenge</html>"), "unavailable", "could not be read"],
    ];
    for (const [file, status, note] of cases) {
      const { fetcher } = fake({ "/robots.txt": file }, html("<h1>Open</h1>"));
      const result = await crawlSite(home, { signal, fetcher });
      expect(result.signals.robots).toBe(status);
      expect(result.pages[0]?.html).toContain("Open");
      if (note) {
        expect(result.pages[0]?.notes?.join(" ")).toContain(note);
        expect(result.cacheSeconds).toBe(0);
      }
    }
    const failing = await crawlSite(home, { signal, fetcher: async (url, opts) => {
      if (url.pathname === "/robots.txt") throw Error("offline");
      return fake({}, html("<h1>Open</h1>")).fetcher(url, opts);
    } });
    expect(failing.pages[0]?.html).toContain("Open");
    expect(failing.pages[0]?.notes?.join(" ")).toContain("robots.txt could not be fetched");
  });

  it("still honors a Disallow rule for the whole site", async () => {
    const { fetcher, calls } = fake({ "/robots.txt": robots("User-agent: *\nDisallow: /") }, html("<h1>Blocked</h1>"));
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.pages[0]?.reason).toContain("robots.txt");
    expect(result.selection).toEqual([]);
    expect(calls).not.toContain(home);
  });

  it("separates blocked answer crawlers from blocked training crawlers and checks key paths", async () => {
    const { fetcher } = fake({ "/robots.txt": robots(
      "User-agent: GPTBot\nDisallow: /\nUser-agent: ClaudeBot\nDisallow: /private\n" +
      "User-agent: OAI-SearchBot\nDisallow: /pricing\nUser-agent: *\nAllow: /") }, html("<h1>Open</h1>"));
    const { signals } = await crawlSite(home, { signal, fetcher });
    expect(signals.blockedBots).toEqual(["OAI-SearchBot"]);
    expect(signals.blockedTrainingBots).toEqual(["GPTBot"]);
    expect(signals.blockedPaths).toEqual({ "OAI-SearchBot": ["/pricing"], GPTBot: ["/", "/pricing", "/blog/", "/docs/"] });
  });

  it("records sitemap dates, near-empty raw HTML and canonicals that name another page", async () => {
    const urls = ["/a", "/b", "/c"].map(path => `<url><loc>${origin}${path}</loc><lastmod>2026-01-02T00:00:00Z</lastmod></url>`);
    const { fetcher } = fake({
      "/sitemap.xml": { body: `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join("")}</urlset>`, contentType: "application/xml" },
      "/": html('<div id="root"></div><script>render()</script>'),
      "/a": html(`<link rel="canonical" href="${origin}/b"><h1>A</h1><p>${"Plenty of server-rendered words. ".repeat(10)}</p>`),
    }, html(`<h1>Page</h1><p>${"Plenty of server-rendered words. ".repeat(10)}</p>`));
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.signals.sitemapDates).toEqual({ urls: 3, dated: 3, distinct: 1, newest: "2026-01-02" });
    expect(result.pages.find(page => page.url === home)?.thinText).toBe(0);
    expect(result.pages.find(page => page.url === origin + "/a")?.canonicalElsewhere).toBe(origin + "/b");
    expect(result.pages.find(page => page.url === origin + "/c")).not.toHaveProperty("thinText");
  });

  it("checks robots rules at every hop, including escaped characters, wildcards, path ends and AgentReady groups", async () => {
    const { fetcher, calls } = fake({
      "/robots.txt": robots("User-agent: *\nDisallow: /\nUser-agent: AgentReady\nDisallow: /products/\n" +
        "Allow: /products/public/\nDisallow: /*test$\nUser-agent: AgentReady\nDisallow: /old"),
      "/": html(["/products/blocked", "/products/public/yes", "/test", "/tests", "/old", "/bounce"].map(x => link(x)).join("")),
      "/bounce": redirect(origin + "/%6fld/item"),
    }, html("<h1>Item</h1>"));
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.selection).toEqual([home, origin + "/products/public/yes", origin + "/tests"]);
    expect(result.pages.find(p => p.url.endsWith("bounce"))?.reason).toContain("robots.txt");
    expect(calls.some(path => /(?:old|%6f|blocked|test$)/.test(path))).toBe(false);
  });

  it("skips noindex and non-HTML inner pages and preserves the shortest TTL", async () => {
    const blocked = [html('<meta name="robots" content="none">'), { noindex: true }, { contentType: "application/json" }];
    for (const file of blocked) {
      const { fetcher } = fake({ "/": html(link("/item")), "/item": { ...html("Private"), ...file } });
      const result = await crawlSite(home, { signal, fetcher });
      expect(result.pages[1]?.reason).toBeTruthy();
      expect(result.pages[1]?.html).toBeUndefined();
      expect(result.selection).toEqual([home]);
      expect(result.attemptedSelection).toEqual([home]);
      expect(result.cacheSeconds).toBe(0);
    }
    const { fetcher } = fake({ "/": { ...html(link("/item")), cacheSeconds: 30 }, "/item": { ...html("Detail"), cacheSeconds: 9 } });
    expect((await crawlSite(home, { signal, fetcher })).cacheSeconds).toBe(9);
  });

  it("reads a cookie-setting page but never caches it", async () => {
    const { fetcher } = fake({ "/": { ...html("<h1>Shop</h1>"), privateResponse: true, cacheSeconds: 0 } });
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.pages[0]?.html).toContain("Shop");
    expect(result.selection).toEqual([home]);
    expect(result.cacheSeconds).toBe(0);
  });

  it("reports a noindex entry page as evidence without following its links", async () => {
    for (const file of [html('<meta name="robots" content="noindex">' + link("/products/a")), { ...html(link("/products/a")), noindex: true }]) {
      const { fetcher, calls } = fake({ "/": file }, html("<p>Item</p>"));
      const result = await crawlSite(home, { signal, fetcher });
      expect(result.pages[0]).toMatchObject({ url: home, noindex: true });
      expect(result.pages[0]?.html).toBeDefined();
      expect(calls).not.toContain(origin + "/products/a");
    }
  });

  it("parses the prefix of an oversized page and records the truncation", async () => {
    const big = { ...html("<h1>Large</h1>"), truncated: true };
    const { fetcher } = fake({ "/": big });
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.pages[0]?.html).toContain("Large");
    expect(result.pages[0]?.notes).toEqual(["Page truncated at 5 MB"]);
    expect(result.selection).toEqual([home]);
  });

  it("detects llms.txt, prompt.txt and an agent card without treating HTML as any of them", async () => {
    const { fetcher } = fake({
      "/": html("<h1>Home</h1>"),
      "/llms.txt": { ...robots("# Shop"), contentType: "text/plain" },
      "/prompt.txt": { ...robots("Help shoppers choose."), contentType: "text/plain" },
      "/.well-known/agent-card.json": { body: "{\"name\":\"Shop\"}", contentType: "application/json" },
    });
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.signals).toMatchObject({ llmsTxt: "found", promptTxt: "found", agentCard: "found", sitemap: "absent" });
    const html404 = fake({
      "/": html("<h1>Home</h1>"),
      "/llms.txt": html("<h1>Not found</h1>"),
      "/prompt.txt": html("<h1>Not found</h1>"),
      "/.well-known/agent-card.json": html("<h1>x</h1>"),
    });
    expect((await crawlSite(home, { signal, fetcher: html404.fetcher })).signals)
      .toMatchObject({ llmsTxt: "absent", promptTxt: "absent", agentCard: "absent" });
  });

  it("detects WebMCP in page source and MCP discovery files or links", async () => {
    const inline = fake({ "/": html('<form toolname="search"></form><script>navigator.modelContext.registerTool({name:"search"})</script>') });
    expect((await crawlSite(home, { signal, fetcher: inline.fetcher })).signals)
      .toMatchObject({ webmcp: "found", mcp: "absent" });
    const linked = fake({ "/": html('<link rel="mcp" href="/.well-known/mcp.json">') });
    expect((await crawlSite(home, { signal, fetcher: linked.fetcher })).signals)
      .toMatchObject({ webmcp: "absent", mcp: "found" });
    const file = fake({
      "/": html("<h1>Home</h1>"),
      "/.well-known/mcp.json": { body: '{"name":"Shop"}', contentType: "application/json" },
    });
    expect((await crawlSite(home, { signal, fetcher: file.fetcher })).signals)
      .toMatchObject({ webmcp: "absent", mcp: "found" });
    const none = fake({ "/": html("<h1>Home</h1>") });
    expect((await crawlSite(home, { signal, fetcher: none.fetcher })).signals)
      .toMatchObject({ webmcp: "absent", mcp: "absent" });
  });

  it("detects AgentReady v2.0.1 discovery surfaces and the missing-path status", async () => {
    const { fetcher } = fake({
      "/": html('<link rel="ai-catalog" href="/.well-known/ai-catalog.json"><link rel="alternate" type="text/markdown" href="/index.md">' +
        link("/llms.txt") + link("/docs/quickstart") + '<pre><code class="language-ts">const x = 1;</code></pre>'),
      "/.well-known/ai-catalog.json": { body: '{"name":"Shop"}', contentType: "application/json" },
      "/openapi.json": { body: '{"openapi":"3.1.0"}', contentType: "application/json" },
      "/.well-known/oauth-authorization-server": { body: '{"issuer":"https://shop.example"}', contentType: "application/json" },
      "/mcp/server-card": { body: '{"name":"Shop"}', contentType: "application/json" },
      "/ask": { status: 405 },
    });
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.signals).toMatchObject({
      aiCatalog: "found", openapi: "found", oauth: "found", serverCard: "found", nlweb: "found",
      markdownMirror: "found", aiCatalogLinked: true, sitemapInRobots: false, notFoundStatus: "404",
    });
    const soft = fake({
      "/": html("<h1>Home</h1>"),
      "/__agentready_missing_7f3a2c__": html("<h1>Everything is fine</h1>"),
    });
    expect((await crawlSite(home, { signal, fetcher: soft.fetcher })).signals.notFoundStatus).toBe("200");
    const listed = fake({
      "/": html("<h1>Home</h1>"),
      "/robots.txt": robots("User-agent: *\nSitemap: " + origin + "/sitemap.xml"),
      "/sitemap.xml": html("<urlset><url><loc>/</loc></url></urlset>"),
    }, html("<h1>Home</h1>"));
    expect((await crawlSite(home, { signal, fetcher: listed.fetcher })).signals.sitemapInRobots).toBe(true);
  });

  it("reports unreadable llms.txt, prompt.txt and agent card probes as unverified, never absent", async () => {
    const { fetcher } = fake({
      "/": html("<h1>Home</h1>"),
      "/llms.txt": { status: 503 },
      "/prompt.txt": { status: 503 },
      "/.well-known/agent-card.json": { status: 403 },
      "/.well-known/mcp.json": { status: 503 },
    });
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.signals).toMatchObject({ llmsTxt: "unverified", promptTxt: "unverified", agentCard: "unverified", mcp: "unverified" });
    expect(result.pages[0]?.notes).toEqual(expect.arrayContaining([
      "Couldn't read llms.txt this time.", "Couldn't read prompt.txt this time.",
    ]));
    expect(result.cacheSeconds).toBe(0);
  });

  it("permits one initial www alias, checks its own policy and blocks later origin changes", async () => {
    const www = "https://www.shop.example";
    const { fetcher, calls } = fake({
      [home]: redirect(www + "/"),
      [www + "/robots.txt"]: robots("User-agent: *\nDisallow: /excluded"),
      [www + "/"]: html(link("/excluded") + link("/item") + link("/safe")),
      [www + "/item"]: redirect(origin + "/bad"),
      [www + "/safe"]: redirect(www + "/cart"),
    });
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.selection).toEqual([www + "/"]);
    expect(calls.slice(0, 4)).toEqual([origin + "/robots.txt", home, www + "/robots.txt", www + "/"]);
    expect(calls.some(path => /(?:bad|excluded|cart)$/.test(path))).toBe(false);
    expect(result.cacheSeconds).toBe(0);
  });

  it("stops a cross-domain redirect without requesting its destination", async () => {
    const { fetcher, calls } = fake({ "/": redirect("https://other.example/") });
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.pages[0]?.reason).toContain("redirect");
    expect(calls.every(path => path.startsWith(home))).toBe(true);
  });

  it("uses only original public links for retrying redirects and timeouts", async () => {
    const paths = ["/old", "/slow", "/blocked", "/noindex"];
    const { fetcher } = fake({
      "/": html(paths.map(p => link(p)).join("")),
      "/old": redirect(origin + "/resolved"),
      "/blocked": redirect("https://elsewhere.example/"),
      "/noindex": html('<meta name="robots" content="noindex">'),
    }, html("Public"));
    const result = await crawlSite(home, { signal, fetcher: async (url, opts) => {
      if (url.pathname === "/slow") throw Error("Details stay private.");
      return fetcher(url, opts);
    } });
    expect(result.selection).toEqual([home, origin + "/resolved"]);
    expect(result.attemptedSelection).toEqual([home, origin + "/old", origin + "/slow"]);
    expect(JSON.stringify(result.pages)).not.toContain("Details stay private");
  });

  it("treats a forbidden robots.txt on a www redirect as allow-all", async () => {
    const www = "https://www.shop.example";
    const { fetcher } = fake({
      [origin + "/products"]: redirect(www + "/products"),
      [www + "/robots.txt"]: { status: 403 },
      [www + "/products"]: html("<h1>Products</h1>"),
    });
    const result = await crawlSite(origin + "/products", { signal, fetcher });
    expect(result.pages[0]).toMatchObject({ url: www + "/products", html: expect.stringContaining("Products") });
    expect(result.signals.robots).toBe("missing");
  });
});

describe("sitemaps and limits", () => {
  const sitemap = html("<urlset><url><loc>/products/a</loc></url></urlset>");
  const flaky = (first: Partial<FetchResult> | "throw", rest = sitemap) => {
    let hits = 0;
    const base = fake({ "/": html(link("/products/a")), "/sitemap.xml": rest }, html("<p>Item</p>"));
    const fetcher: Fetcher = async (url, opts) => {
      if (url.pathname === "/sitemap.xml" && !hits++ && first === "throw") throw Error("reset");
      if (url.pathname === "/sitemap.xml" && hits === 1 && first !== "throw") return { status: 200, body: "", contentType: "text/html", privateResponse: false, ...first };
      return base.fetcher(url, opts);
    };
    return { fetcher, hits: () => hits };
  };

  it("retries a flaky sitemap once and still reports it as found", async () => {
    for (const first of ["throw", { status: 503 }, { status: 429 }] as const) {
      const { fetcher, hits } = flaky(first);
      const result = await crawlSite(home, { signal, fetcher });
      expect(result.signals.sitemap).toBe("found");
      expect(hits()).toBe(2);
    }
  });

  it("marks a sitemap that keeps failing as unverified, with a page note and no cache", async () => {
    for (const bad of [{ status: 503 }, { status: 403 }, { status: 200, body: "<urlset", contentType: "application/xml" }]) {
      const { fetcher } = fake({ "/": html("<h1>Home</h1>"), "/sitemap.xml": bad });
      const result = await crawlSite(home, { signal, fetcher });
      expect(result.signals.sitemap).toBe("unverified");
      expect(result.pages[0]?.notes).toContain("Couldn't read the sitemap this time.");
      expect(result.cacheSeconds).toBe(0);
    }
    const timeout: Fetcher = async url => {
      if (url.pathname === "/sitemap.xml") throw Error("timeout");
      return { status: url.pathname === "/" ? 200 : 404, body: "<h1>Home</h1>", contentType: "text/html", privateResponse: false };
    };
    expect((await crawlSite(home, { signal, fetcher: timeout })).signals.sitemap).toBe("unverified");
  });

  it("calls the sitemap absent only when every candidate is 404 or 410 and robots listed none", async () => {
    const gone = fake({ "/": html("<h1>Home</h1>"), "/sitemap.xml": { status: 410 } });
    expect((await crawlSite(home, { signal, fetcher: gone.fetcher })).signals.sitemap).toBe("absent");
    const listed = fake({
      "/": html("<h1>Home</h1>"),
      "/robots.txt": robots("Sitemap: " + origin + "/map.xml"),
      "/map.xml": { status: 503 },
    });
    expect((await crawlSite(home, { signal, fetcher: listed.fetcher })).signals.sitemap).toBe("unverified");
    const noRobots = fake({ "/": html("<h1>Home</h1>"), "/robots.txt": { status: 500 } });
    expect((await crawlSite(home, { signal, fetcher: noRobots.fetcher })).signals.sitemap).toBe("unverified");
  });

  it("does not call a sitemap missing when robots lists one the crawler cannot safely read", async () => {
    for (const sitemap of ["https://other.example/sitemap.xml", origin + "/sitemap.xml?token=secret"]) {
      const { fetcher } = fake({
        "/": html("<h1>Home</h1>"),
        "/robots.txt": robots("Sitemap: " + sitemap),
        "/sitemap.xml": { status: 404 },
      });
      const result = await crawlSite(home, { signal, fetcher });
      expect(result.signals.sitemap).toBe("unverified");
    }
  });

  it("reads robots, sitemap and probes before any further page and keeps them out of the page budget", async () => {
    const { fetcher, calls } = fake({ "/": html(catalog(25)) }, html("<p>Item</p>"));
    const result = await crawlSite(home, { signal, fetcher });
    expect(calls.slice(0, 7)).toEqual(["/robots.txt", "/", "/sitemap.xml", "/llms.txt", "/prompt.txt", "/.well-known/agent-card.json", "/.well-known/mcp.json"].map(path => origin + path));
    expect(result.signals.sitemap).toBe("absent");
  });

  it("reads only same-origin URL entries from a bounded sitemap index", async () => {
    const { fetcher, calls } = fake({
      "/": html("<h1>Home</h1>"),
      "/robots.txt": robots("User-agent: *\nSitemap: " + origin + "/index.xml"),
      "/index.xml": html("<sitemapindex><sitemap><loc>/products.xml</loc></sitemap>" +
          "<sitemap><loc>https://other.example/third.xml</loc></sitemap></sitemapindex>"),
      "/products.xml": html('<urlset xmlns:image="https://images.example"><url><loc>' + origin + "/products/demo</loc>" +
          "<image:image><image:loc>/unwanted</image:loc></image:image></url><url><loc>/checkout</loc></url></urlset>"),
    }, html("<h1>Product</h1>"));
    const result = await crawlSite(home, { signal, fetcher });
    expect(calls.filter(href => href.endsWith(".xml"))).toHaveLength(3);
    expect(result.selection).toEqual([home, origin + "/products/demo"]);
    expect(calls.some(path => /other|unwanted|checkout/.test(path))).toBe(false);
  });

  it("reads sitemap indexes with non-XML and paginated child sitemap URLs", async () => {
    const index = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      "<sitemap><loc>" + origin + "/sitemap_pages.phtml</loc></sitemap>" +
      "<sitemap><loc>" + origin + "/sitemap_products.phtml?page=1</loc></sitemap>" +
      "</sitemapindex>";
    const pages = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      "<url><loc>" + origin + "/products/from-pages</loc></url></urlset>";
    const products = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      "<url><loc>" + origin + "/products/from-products</loc></url></urlset>";
    const { fetcher, calls } = fake({
      "/": html("<h1>Home</h1>"),
      "/robots.txt": robots("Sitemap: " + origin + "/sitemap.xml"),
      "/sitemap.xml": { body: index, contentType: "text/html; charset=ISO-8859-7" },
      "/sitemap_pages.phtml": { body: pages, contentType: "text/html; charset=ISO-8859-7" },
      "/sitemap_products.phtml": { body: products, contentType: "text/html; charset=ISO-8859-7" },
    }, html("<h1>Product</h1>"));
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.signals.sitemap).toBe("found");
    expect(result.selection).toEqual(expect.arrayContaining([
      home, origin + "/products/from-pages", origin + "/products/from-products",
    ]));
    expect(calls).toContain(origin + "/sitemap_pages.phtml");
    expect(calls).toContain(origin + "/sitemap_products.phtml?page=1");
  });

  it("does not call a readable sitemap missing when none of its URLs can be crawled", async () => {
    const documents = [
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>',
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        "<sitemap><loc>https://other.example/sitemap.xml</loc></sitemap></sitemapindex>",
    ];
    for (const body of documents) {
      const { fetcher } = fake({ "/": html("<h1>Home</h1>"), "/sitemap.xml": html(body) });
      const result = await crawlSite(home, { signal, fetcher });
      expect(result.signals.sitemap).toBe("found");
      expect(result.selection).toEqual([home]);
    }
  });

  it("does not use malformed sitemaps or XML document type declarations", async () => {
    for (const body of ["<urlset><url><loc>/ignored</loc></url>",
      '<!DOCTYPE urlset SYSTEM "https://other.example/o"><urlset><url><loc>/ignored</loc></url></urlset>']) {
      const { fetcher, calls } = fake({ "/": html("Home"), "/sitemap.xml": html(body) });
      expect((await crawlSite(home, { signal, fetcher })).selection).toEqual([home]);
      expect(calls).toHaveLength(14);
    }
  });

  it("never exceeds the shared request budget across parallel redirect chains", async () => {
    const files: Record<string, Partial<FetchResult>> = { "/": html(catalog(40)) };
    for (let i = 0; i < 40; i++) {
      const path = "/products/item-" + i;
      files[path] = redirect(origin + path + "/a");
      files[path + "/a"] = redirect(origin + path + "/b");
      files[path + "/b"] = redirect(origin + path + "/c");
    }
    const { fetcher, calls, peak } = fake(files, html("<h1>Final</h1>"));
    const result = await crawlSite(home, { signal, fetcher });
    // 40 page reads share one budget; robots, sitemap, llms.txt, prompt.txt and the agent card are reserved separately.
    expect(result.requests).toBe(53);
    expect(calls).toHaveLength(53);
    expect(peak()).toBeLessThanOrEqual(3);
    expect(result.cacheSeconds).toBe(0);
    expect(result.bytes).toBeLessThanOrEqual(48 * 1024 * 1024);
    expect(result.pages.some(page => page.reason?.includes("limit"))).toBe(true);
  });

  it("passes the shared signal to the fetcher and reports partial results on cancellation", async () => {
    const controller = new AbortController();
    const { fetcher } = fake({ "/": html(catalog(19)) }, html("Item"));
    const result = await crawlSite(home, { signal: controller.signal, fetcher: async (url, opts) => {
      if (url.pathname.startsWith("/products/")) {
        controller.abort();
        expect(opts?.signal?.aborted).toBe(true);
      }
      return fetcher(url, opts);
    } });
    expect(result.cacheSeconds).toBe(0);
    expect(result.selection).toEqual([home]);
    expect(result.pages.at(-1)?.reason).toContain("deadline");
    expect(result.requests).toBeLessThanOrEqual(15);
  });
});

describe("public fetch metadata", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each([
    ["public, max-age=60", "Accept-Encoding"],
    ["max-age=60", ""],
    ["public, private", ""],
    ["public, no-store", ""],
    ["public", "Cookie"],
  ])("reads anonymous HTML that sets a cookie without caching it (%s, %s)", async (control, vary) => {
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      expect(new Headers(init.headers).has("cookie")).toBe(false);
      if (url.pathname !== "/") return new Response("", {status:404});
      return new Response("<h1>Shop</h1>", { headers: {
        "set-cookie": "anonymous=1", "cache-control": control, vary, "content-type": "text/html",
      }});
    });
    const result = await crawlSite(home, {signal});
    expect(result.pages[0]?.html).toContain("Shop");
    expect(result.cacheSeconds).toBe(0);
    expect((await publicFetch(new URL(home))).privateResponse).toBe(true);
  });
  it("decodes the declared charset and strips a byte order mark", async () => {
    vi.stubGlobal("fetch", async () => new Response(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("café")]), {
      headers: { "content-type": "text/plain; charset=utf-8" },
    }));
    expect((await publicFetch(new URL(home))).body).toBe("café");
    vi.stubGlobal("fetch", async () => new Response(Buffer.from([0x63, 0x61, 0x66, 0xe9]), {
      headers: { "content-type": "text/html; charset=iso-8859-1" },
    }));
    expect((await publicFetch(new URL(home))).body).toBe("café");
  });
  it("reports truncated streams, noindex headers, and remaining shared cache lifetime", async () => {
    const request = vi.fn(async () => new Response("too long", {
      headers: { "cache-control": "max-age=90, s-maxage=60", age: "10", "x-robots-tag": "noindex,nofollow" },
    }));
    vi.stubGlobal("fetch", request);
    const file = await publicFetch(new URL(home), { maxBytes: 4, signal });
    expect(file).toMatchObject({ truncated: true, noindex: true, nofollow: true, cacheSeconds: 50, bytes: 4 });
    expect(request).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ redirect: "manual", signal: expect.any(AbortSignal) }));
  });
});
