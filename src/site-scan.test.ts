import { createServer } from "node:http";
import { once } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { Fetcher } from "./fetcher.js";
import { createApp } from "./server.js";
import { configuredStore, memoryStore } from "./site-store.js";
import { canReview, CONTINGENCY, INFRA_RESERVATION, MODEL_RESERVATION, SEARCH_CAP, STOP_NEXUS } from "./site-nexus.js";
import { createSiteScanner, parseSiteRequest, type SiteOptions } from "./site-scan.js";

const url = "https://catalog.example/";
const signal = new AbortController().signal;
const listing = (price = 25) => `<title>Private-looking test canary</title><h1>Bike Shop</h1>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Repair kit",
"offers":{"@type":"Offer","identifier":"kit","price":"25","priceCurrency":"AED","url":"/buy/kit"}}</script>
<article><h2>Repair kit</h2><p>AED ${price}</p></article>`;
function shop(ttl = 600) {
  const links = Array.from({length: 35}, (_,i) => '<a href="/products/item-' + i + '">Product</a>').join("");
  const profile = { status: 200, price: 37, ttl };
  const fetcher: Fetcher = vi.fn(async (u: URL) => ({
    status: /txt$|xml$/.test(u.pathname) ? 404 : u.pathname === "/" ? 200 : profile.status,
    contentType: "text/html", body: u.pathname === "/" ? "<h1>Bike Shop</h1>" + links : listing(profile.price),
    cacheSeconds: profile.ttl, privateResponse: false,
  }));
  return { profile, fetcher };
}
const goodUsage = { prompt_tokens: 5000, completion_tokens: 300, cost: 0.01 };
const verdict = (summary: string, v = "partial") => ({ verdict: v, summary });
const answer = (fixes: unknown[] = [{ title: "Show one price", why: "Agents compare the page with the Offer.", pages: [url + "products/item-0"], severity: "high" }]) =>
  JSON.stringify({ discover: verdict("Readable, no llms.txt.", "pass"), list: verdict("Repair kit is listed."), buy: verdict("No booking link."), fixes });
function model(content = answer(), usage: unknown = goodUsage) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json({
    model: "test-model", usage, choices: [{finish_reason:"stop", message:{content}}],
  }));
}
function fixture(overrides: Partial<SiteOptions> = {}) {
  const { profile, fetcher } = shop();
  const provider = model();
  const store = memoryStore();
  const config = {store, fetcher, dailyReviews: 10, nexus: { apiKey: "test", fetch: provider }, ...overrides};
  const scan = createSiteScanner(config);
  const run = (nexus = true, address = url) => scan({url: address, nexus}, "visitor", signal);
  return {store, config, provider, run, profile, fetcher};
}

describe("site review budget and evidence", () => {
  it("makes one bounded call with compact evidence and returns validated pillars and fixes", async () => {
    const { run, provider } = fixture();
    const report = await run();
    expect(report.pages).toHaveLength(20);
    expect(report.more).toBe(16);
    expect(report.analysis).toBe("nexus");
    expect(report.model).toBe("test-model");
    expect(report.signals).toMatchObject({ sitemap: "absent", llmsTxt: "absent", promptTxt: "absent", agentCard: "absent", mcp: "absent", webmcp: "absent" });
    expect(report.pillars).toEqual({
      discover: verdict("Readable, no llms.txt.", "pass"), list: verdict("Repair kit is listed."), buy: verdict("No booking link."),
    });
    expect(report.findings[0]?.id).toBe("price-conflict");
    expect(report.findings.find(f => f.id === "price-conflict")?.snippet?.lang).toBe("json");
    const llms = report.bundle.find(file => file.file === "llms.txt");
    expect(llms?.code).toContain(url + "products/item-0");
    expect(report.bundle.find(file => file.file === "sitemap.xml")?.code).toContain("<loc>" + url + "products/item-1</loc>");
    expect(report.aiFixes).toHaveLength(1);
    expect(report.aiFixes[0]).toMatchObject({ title: "Show one price", pages: [url + "products/item-0"], severity: "high" });
    const code = JSON.parse(report.aiFixes[0]!.snippet!.code);
    expect(JSON.stringify(code)).toContain("Repair kit");
    expect(SEARCH_CAP).toBe(200000);
    expect(MODEL_RESERVATION + CONTINGENCY + INFRA_RESERVATION).toBeLessThanOrEqual(SEARCH_CAP);
    expect(provider).toHaveBeenCalledTimes(1);
    const [[, init]] = provider.mock.calls;
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({ model: "auto", stream: false, temperature: 0, response_format: { type: "json_object" }, prompt_truncate_len: 10240, max_tokens: 800 });
    expect(body.tools).toBeUndefined();
    expect(body.messages[1].content.length).toBeLessThanOrEqual(20_000);
    expect(body.messages[1].content).toContain("catalog.example");
    expect(String(init?.body)).not.toMatch(/cookie|authorization|test-model/i);
    expect(canReview({apiKey:"k",model:"unknown"})).toBe(false);
    expect(canReview({apiKey:"k",baseUrl:"https://unknown.example/"})).toBe(false);
  });

  it("does not propose a sitemap when a non-XML sitemap index is readable", async () => {
    const fetcher: Fetcher = async (u: URL) => {
      const base = { status: 200, privateResponse: false, cacheSeconds: 600 };
      if (u.pathname === "/robots.txt") {
        return { ...base, contentType: "text/plain", body: `User-agent: *\nAllow: /\nSitemap: ${url}sitemap.xml` };
      }
      if (u.pathname === "/sitemap.xml") {
        return { ...base, contentType: "text/html", body: '<?xml version="1.0" encoding="UTF-8"?>' +
          '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          `<sitemap><loc>${url}sitemap_pages.phtml</loc></sitemap>` +
          `<sitemap><loc>${url}sitemap_products.phtml?page=1</loc></sitemap></sitemapindex>` };
      }
      if (u.pathname === "/sitemap_pages.phtml" || u.pathname === "/sitemap_products.phtml") {
        return { ...base, contentType: "text/html", body: '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          `<url><loc>${url}products/item-0</loc></url></urlset>` };
      }
      if (/txt$|xml$|agent-card/.test(u.pathname)) return { ...base, status: 404, contentType: "text/plain", body: "" };
      return { ...base, contentType: "text/html", body: listing() };
    };
    const report = await createSiteScanner({ store: memoryStore(), fetcher, nexus: null, dailyReviews: 1 })(
      { url, nexus: false }, "visitor", signal,
    );
    expect(report.signals.sitemap).toBe("found");
    expect(report.findings.map(finding => finding.id)).not.toContain("sitemap");
    expect(report.bundle.map(file => file.file)).not.toContain("sitemap.xml");
  });

  it("runs Nexus by default and skips it only when explicitly declined", async () => {
    const { run, provider } = fixture();
    expect((await run(false)).analysis).toBe("rules");
    expect(provider).not.toHaveBeenCalled();
    const report = await run();
    expect(report.analysis).toBe("nexus");
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it("falls back to rule-based pillars when the reply is not valid JSON, and does not cache that report", async () => {
    const api = model("here is my review");
    const { run } = fixture({ nexus: { apiKey: "test", fetch: api } });
    const report = await run();
    expect(report).toMatchObject({ analysis: "rules", model: null, aiFixes: [] });
    for (const key of ["discover", "list", "buy"] as const) {
      expect(["pass", "partial", "fail"]).toContain(report.pillars[key].verdict);
      expect(report.pillars[key].summary.length).toBeGreaterThan(0);
    }
    expect((await run()).cached).toBe(false);
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("drops hallucinated URLs and invalid fixes", async () => {
    const api = model(answer([
      { title: "Real and invented", why: "Mixed pages.", pages: [url + "products/item-1", "https://evil.example/x"], severity: "medium" },
      { title: "Only invented", why: "Nothing real.", pages: ["https://evil.example/y"], severity: "high" },
      { title: "Bad severity", why: "x", pages: [], severity: "urgent" },
      { title: "x".repeat(81), why: "Too long a title.", pages: [], severity: "low" },
    ]));
    const report = await fixture({ nexus: { apiKey: "test", fetch: api } }).run();
    expect(report.analysis).toBe("nexus");
    expect(report.aiFixes.map(fix => [fix.title, fix.pages])).toEqual([["Real and invented", [url + "products/item-1"]]]);
  });

  it("maintains separate reports by analysis mode and caches only completed checks", async () => {
    const {run,provider,fetcher} = fixture();
    const first = await run(false);
    expect(first.analysis).toBe("rules");
    expect(provider).not.toHaveBeenCalled();
    expect((await run(false)).cached).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(26);
    expect((await run()).cached).toBe(false);
    expect((await run()).cached).toBe(true);
    expect(provider).toHaveBeenCalledTimes(1);
    expect((await run(false)).analysis).toBe("rules");
  });

  it("coalesces jobs on two instances and isolates different origins", async () => {
    const {run, config, provider, fetcher} = fixture();
    const other = createSiteScanner(config);
    const jobs = await Promise.all([run(),other({url,nexus:true},"visitor2",signal)]);
    expect(jobs.filter(r => r.cached)).toHaveLength(1);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(26);
    expect((await run(false, "https://www.catalog.example/")).pages[0]?.url).toBe("https://www.catalog.example/");
  });

  it("reuses the review only on exact evidence and never overrides origin cache control", async () => {
    const {run, profile, provider} = fixture();
    profile.ttl = 0;
    await run();
    expect(await run()).toMatchObject({cached:false,analysisCached:true});
    profile.price = 39;
    expect(await run()).toMatchObject({cached:false,analysisCached:false});
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it("keeps a fixed daily list, excludes unlisted private paths and retries temporary failures", async () => {
    const {run,profile} = fixture();
    profile.status = 503;
    const partial = await run(false);
    expect(partial.pages.filter(p => p.status === "skipped")).toHaveLength(19);
    profile.status = 200;
    const complete = await run(false,url+"products/another");
    expect(complete.pages.filter(p => p.status === "checked")).toHaveLength(20);
    expect(complete.pages.map(p => p.url)).toEqual(partial.pages.map(p => p.url));
    expect(complete.cached).toBe(false);
    const outsider = fixture();
    const first = await outsider.run(false,url+"hidden-document");
    expect(first.pages[0]?.url).toContain("hidden-document");
    expect(JSON.stringify(await outsider.run(false))).not.toContain("hidden-document");
  });

  it("rediscovers the catalog when a failed crawl left only the homepage eligible", async () => {
    const { run, profile } = fixture();
    profile.status = 404;
    expect((await run(false)).pages.filter(p => p.status === "checked")).toHaveLength(1);
    profile.status = 200;
    expect((await run(false)).pages.filter(p => p.status === "checked")).toHaveLength(20);
    expect((await run(false)).cached).toBe(true);
  });

  it("falls back before making a call when the daily reservation or provider is unavailable", async () => {
    const { run, provider } = fixture({ dailyReviews: 0 });
    expect((await run()).analysis).toBe("rules");
    expect(provider).not.toHaveBeenCalled();
    const without = await fixture({nexus:null}).run();
    expect(without).toMatchObject({ analysis: "rules", model: null });
    expect(without.pillars.discover.verdict).toBeTruthy();
    await expect(fixture({store:null}).run()).rejects.toMatchObject({status:503});
  });

  it.each([[null], [{ prompt_tokens: 0, completion_tokens: 1, cost: 0 }], [{ prompt_tokens: 1, completion_tokens: 1 }]])(
    "rejects missing metering without a retry (%j)", async usage => {
      const api = model(answer(), usage);
      const result = await fixture({nexus:{apiKey:"test",fetch:api}}).run();
      expect(result.analysis).toBe("rules");
      expect(result.pillars.buy.summary).toBeTruthy();
      expect(api).toHaveBeenCalledTimes(1);
    },
  );

  it("retains failed reservations and trips the shared stop on over-budget usage",async () => {
    const api = model(answer(),{ ...goodUsage,cost:0.5 });
    const {run,store} = fixture({nexus:{apiKey:"test",fetch:api}});
    expect((await run()).analysis).toBe("rules");
    expect(await store.get(STOP_NEXUS)).toBe(true);
    expect((await run()).analysis).toBe("rules");
    expect(api).toHaveBeenCalledTimes(1);
    const failure = vi.fn(async () => { throw new Error("network timeout"); });
    const failed = fixture({dailyReviews:1, nexus:{apiKey:"test",fetch:failure}});
    await failed.run();
    await failed.run();
    expect(failure).toHaveBeenCalledTimes(1);
  });

  it("reads a cookie-setting page and a truncated oversized page as checked", async () => {
    const fetcher: Fetcher = vi.fn(async (u: URL) => ({
      status: /txt$|xml$/.test(u.pathname) ? 404 : 200, contentType: "text/html", body: listing(), privateResponse: true,
      cacheSeconds: 0, truncated: u.pathname === "/", bytes: 5 * 1024 * 1024,
    }));
    const store = memoryStore();
    const report = await createSiteScanner({ store, fetcher, nexus: null, dailyReviews: 1 })({ url, nexus: false }, "v", signal);
    expect(report.pages[0]).toMatchObject({ status: "checked" });
    expect(report.pages[0]?.evidence).toContain("Page truncated at 5 MB");
  });

  it("treats a robots.txt server error as allow-all and notes it", async () => {
    const fetcher: Fetcher = vi.fn(async (u: URL) => ({
      status: u.pathname === "/robots.txt" ? 503 : /txt$|xml$/.test(u.pathname) ? 404 : 200,
      contentType: "text/html", body: listing(), privateResponse: false, cacheSeconds: 600,
    }));
    const report = await createSiteScanner({ store: memoryStore(), fetcher, nexus: null, dailyReviews: 1 })({ url, nexus: false }, "v", signal);
    expect(report.pages[0]).toMatchObject({ status: "checked" });
    expect(report.pages[0]?.evidence.join(" ")).toContain("robots.txt returned HTTP 503");
  });
});

describe("public site API", () => {
  it("rejects ambiguous consent and unsupported payloads",() => {
    for (const body of [null, {url,nexus:"true"}, {url,code:"secret"}, {url: url + "?auth=secret"}, {url:"http://localhost"}]) {
      expect(() => parseSiteRequest(body)).toThrow();
    }
    expect(parseSiteRequest({url})).toEqual({url,nexus:true});
    expect(parseSiteRequest({url,nexus:false})).toEqual({url,nexus:false});
    expect(configuredStore({NODE_ENV:"production"})).toBeNull();
  });
  it("supports streamed progress, JSON and strict payload validation",async () => {
    const {fetcher,provider} = fixture();
    const server = createServer(createApp({fetcher, nexus:{apiKey:"test",fetch:provider},siteStore:memoryStore()}));
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw Error();
      const path = "http://127.0.0.1:" + address.port + "/api/site-scan";
      const post = (body: string,accept = "application/json") => fetch(path,{method:"POST",
        headers:{"content-type":"application/json",accept},body});
      expect((await fetch(path)).status).toBe(405);
      expect((await post('{"url":"x","url":"y"}')).status).toBe(400);
      expect((await post("x".repeat(9000))).status).toBe(400);
      expect((await post(JSON.stringify({url,nexus:1}))).status).toBe(400);
      const stream = await post(JSON.stringify({url}),"application/x-ndjson");
      const messages = (await stream.text()).trim().split("\n").map(line=>JSON.parse(line));
      expect(messages[0]).toMatchObject({type:"progress",checked:1});
      expect(messages.at(-1)).toMatchObject({type:"result",report:{analysis:"nexus",pillars:{discover:{verdict:"pass"}}}});
      expect((await (await post(JSON.stringify({url}))).json()).cached).toBe(true);
      expect(provider).toHaveBeenCalledTimes(1);
    } finally { server.close(); }
  });
});
