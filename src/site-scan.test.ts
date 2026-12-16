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
const goodUsage = { prompt_tokens: 70, completion_tokens: 6, cost: 0.000018 };
function model(content = "1", usage: unknown = goodUsage) {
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
  it("uses at most three bounded, tool-free calls for 20 pages, with no business text or URLs", async () => {
    const { run, provider } = fixture();
    const report = await run();
    expect(report.pages).toHaveLength(20);
    expect(report.more).toBe(16);
    expect(report.analysis).toBe("nexus");
    expect(report.findings[0]?.id).toBe("price-conflict");
    expect(SEARCH_CAP).toBe(200000);
    expect(MODEL_RESERVATION + CONTINGENCY + INFRA_RESERVATION).toBeLessThanOrEqual(SEARCH_CAP);
    expect(provider).toHaveBeenCalledTimes(3);
    for (const [,init] of provider.mock.calls) {
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({model:"auto", prompt_truncate_len:512, max_tokens:64, n:1, reasoning_effort:"none"});
      expect(body.tools).toBeUndefined();
      expect(String(init?.body)).not.toMatch(/canary|catalog\.example|http|AED|Bike Shop|test-model|37/);
      expect(body.prompt_truncate_len * 50 + body.max_tokens * 200).toBeLessThanOrEqual(MODEL_RESERVATION / 3);
    }
    expect(canReview({apiKey:"k",model:"unknown"})).toBe(false);
    expect(canReview({apiKey:"k",baseUrl:"https://unknown.example/"})).toBe(false);
  });

  it("maintains separate reports by consent and caches only completed checks", async () => {
    const {run,provider,fetcher} = fixture();
    const first = await run(false);
    expect(first.analysis).toBe("rules");
    expect(provider).not.toHaveBeenCalled();
    expect((await run(false)).cached).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(22);
    expect((await run()).cached).toBe(false);
    expect((await run()).cached).toBe(true);
    expect(provider).toHaveBeenCalledTimes(3);
    expect((await run(false)).analysis).toBe("rules");
  });

  it("coalesces jobs on two instances and isolates different origins", async () => {
    const {run, config, provider, fetcher} = fixture();
    const other = createSiteScanner(config);
    const jobs = await Promise.all([run(),other({url,nexus:true},"visitor2",signal)]);
    expect(jobs.filter(r => r.cached)).toHaveLength(1);
    expect(provider).toHaveBeenCalledTimes(3);
    expect(fetcher).toHaveBeenCalledTimes(22);
    expect((await run(false, "https://www.catalog.example/")).pages[0]?.url).toBe("https://www.catalog.example/");
  });

  it("reuses ranking only on exact evidence and never overrides origin cache control", async () => {
    const {run, profile, provider} = fixture();
    profile.ttl = 0;
    await run();
    expect(await run()).toMatchObject({cached:false,analysisCached:true});
    profile.price = 39;
    expect(await run()).toMatchObject({cached:false,analysisCached:false});
    expect(provider).toHaveBeenCalledTimes(6);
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
    expect((await run()).analysis).toBe("fallback");
    expect(provider).not.toHaveBeenCalled();
    expect((await fixture({nexus:null}).run()).analysis).toBe("fallback");
    await expect(fixture({store:null}).run()).rejects.toMatchObject({status:503});
  });

  it.each([["1", null],["99",goodUsage],["1 1",goodUsage],["<script>buy now</script>",goodUsage]])(
    "rejects missing metering or invalid ranks without a retry (%s)", async (text,usage) => {
      const api = model(String(text),usage);
      const result = await fixture({nexus:{apiKey:"test",fetch:api}}).run();
      expect(result.analysis).toBe("fallback");
      expect(result.findings.length).toBeGreaterThan(0);
      expect(api).toHaveBeenCalledTimes(2);
    },
  );

  it("retains failed reservations and trips the shared stop on over-budget usage",async () => {
    const api = model("1",{ ...goodUsage,cost:0.06 });
    const {run,store} = fixture({nexus:{apiKey:"test",fetch:api}});
    expect((await run()).analysis).toBe("fallback");
    expect(await store.get(STOP_NEXUS)).toBe(true);
    expect((await run()).analysis).toBe("fallback");
    expect(api).toHaveBeenCalledTimes(2);
    const failure = vi.fn(async () => { throw new Error("network timeout"); });
    const failed = fixture({dailyReviews:1, nexus:{apiKey:"test",fetch:failure}});
    await failed.run();
    await failed.run();
    expect(failure).toHaveBeenCalledTimes(2);
  });
});

describe("public site API", () => {
  it("rejects ambiguous consent and unsupported payloads",() => {
    for (const body of [null, {url,nexus:"true"}, {url,code:"secret"}, {url: url + "?auth=secret"}, {url:"http://localhost"}]) {
      expect(() => parseSiteRequest(body)).toThrow();
    }
    expect(parseSiteRequest({url})).toEqual({url,nexus:false});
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
      expect(messages.at(-1)).toMatchObject({type:"result",report:{analysis:"rules"}});
      expect((await (await post(JSON.stringify({url}))).json()).cached).toBe(true);
      expect(provider).not.toHaveBeenCalled();
    } finally { server.close(); }
  });
});
