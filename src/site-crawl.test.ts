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
    const sitemap = total > 500 ? 0 : 1;
    expect(result.requests).toBe(checked + 1 + sitemap);
    expect(result.cacheSeconds).toBe(600);
    expect(calls.filter(url => url.endsWith("robots.txt"))).toHaveLength(1);
    expect(calls.filter(url => url.endsWith("sitemap.xml"))).toHaveLength(sitemap);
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
    const large = 1536 * 1024;
    const { fetcher } = fake({ "/": html(catalog(25)) }, html("<p>Item</p>"));
    const limits: number[] = [];
    const result = await crawlSite(home, { signal, fetcher: async (url, opts) => {
      limits.push(opts!.maxBytes!);
      const file = await fetcher(url, opts);
      return file.status === 200 ? { ...file, body: file.body.padEnd(1_440_000) } : file;
    } });
    expect(limits.slice(0, 3)).toEqual([512 * 1024, large, 512 * 1024]);
    expect(result.selection).toHaveLength(8);
    expect(result.pages).toHaveLength(20);
    expect(result.attemptedSelection).toHaveLength(20);
    expect(result.cacheSeconds).toBe(0);
    expect(result.bytes).toBe(12 * 1024 * 1024);
    expect(result.pages[8]?.reason).toContain("size limit");
  });

  it("uses only the stored sample for later requests", async () => {
    const { fetcher, calls } = fake({}, html(link("/products/another")));
    const selection = [home, origin + "/products/kept"];
    const result = await crawlSite(origin + "/products/new", { signal, selection, fetcher });
    expect(result.selection).toEqual(selection);
    expect(calls).toEqual([origin + "/robots.txt", ...selection]);
    for (const bad of [[], [home, "https://elsewhere.example/"], Array(21).fill(home), [origin + "/checkout"]])
      await expect(crawlSite(home, { signal, selection: bad, fetcher })).rejects.toThrow();
    expect(calls).toHaveLength(3);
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
    expect(calls).toEqual([origin + "/robots.txt", home, origin + "/sitemap.xml"]);
    expect(result.selection).toEqual([home]);
  });

  it("enforces uncached robots rules while checking up to 20 public pages", async () => {
    const { fetcher, calls } = fake({
      "/robots.txt": { ...robots("User-agent: *\nDisallow: /products/item-1$"), privateResponse: true },
      "/": html(catalog(25)),
    }, html("<p>Item</p>"));
    const result = await crawlSite(home, { signal, fetcher });
    expect(result.selection).toHaveLength(20);
    expect(calls).not.toContain(origin + "/products/item-1");
    expect(result.cacheSeconds).toBe(0);
  });

  it("returns no evidence when robots permissions cannot be established", async () => {
    for (const file of [{ status: 503 }, { status: 401 }, robots("<html>challenge</html>"),
      { ...robots("User-agent: *"), truncated: true }, robots("User-agent: *\nDisallow: /")]) {
      const { fetcher, calls } = fake({ "/robots.txt": file }, html("<h1>Blocked</h1>"));
      const result = await crawlSite(home, { signal, fetcher });
      expect(result.pages[0]?.reason).toContain("robots.txt");
      expect(result.selection).toEqual([]);
      expect(result.cacheSeconds).toBe(0);
      expect(calls).toEqual([origin + "/robots.txt"]);
    }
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

  it("honors both HTML and header noindex, private and oversize flags and preserves the shortest TTL", async () => {
    const blocked = [html('<meta name="robots" content="none">'), { noindex: true }, { privateResponse: true },
      { truncated: true }, { body: "x".repeat(1536 * 1024 + 1) }, { contentType: "application/json" }];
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
    const paths = ["/old", "/slow", "/blocked", "/private-cookie", "/noindex"];
    const { fetcher } = fake({
      "/": html(paths.map(p => link(p)).join("")),
      "/old": redirect(origin + "/resolved"),
      "/blocked": redirect("https://elsewhere.example/"),
      "/private-cookie": { privateResponse: true },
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

  it("stops the entire crawl if robots permissions cannot be verified on a www redirect", async () => {
    const www = "https://www.shop.example";
    const { fetcher, calls } = fake({
      [origin + "/products"]: redirect(www + "/products"),
      [www + "/robots.txt"]: { status: 403 },
    });
    const result = await crawlSite(origin + "/products", { signal, fetcher });
    expect(result.selection).toEqual([]);
    expect(result.cacheSeconds).toBe(0);
    expect(calls).toEqual([origin + "/robots.txt", origin + "/products", www + "/robots.txt"]);
  });
});

describe("sitemaps and limits", () => {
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

  it("does not use malformed sitemaps or XML document type declarations", async () => {
    for (const body of ["<urlset><url><loc>/ignored</loc></url>",
      '<!DOCTYPE urlset SYSTEM "https://other.example/o"><urlset><url><loc>/ignored</loc></url></urlset>']) {
      const { fetcher, calls } = fake({ "/": html("Home"), "/sitemap.xml": html(body) });
      expect((await crawlSite(home, { signal, fetcher })).selection).toEqual([home]);
      expect(calls).toHaveLength(3);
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
    expect(result.requests).toBe(32);
    expect(calls).toHaveLength(32);
    expect(peak()).toBeLessThanOrEqual(3);
    expect(result.cacheSeconds).toBe(0);
    expect(result.bytes).toBeLessThanOrEqual(12 * 1024 * 1024);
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
    expect(result.requests).toBeLessThanOrEqual(4);
  });
});

describe("public fetch metadata", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each([
    ["public, max-age=60", "Accept-Encoding", true],
    ["max-age=60", "", false],
    ["public, private", "", false],
    ["public, no-store", "", false],
    ["public", "Cookie", false],
  ])("restricts anonymous HTML when Set-Cookie is present (%s, %s)", async (control,vary,allowed) => {
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      expect(new Headers(init.headers).has("cookie")).toBe(false);
      if (url.pathname !== "/") return new Response("", {status:404});
      return new Response("<h1>Shop</h1>", { headers: {
        "set-cookie": "anonymous=1", "cache-control": control, vary, "content-type": "text/html",
      }});
    });
    const result = await crawlSite(home, {signal});
    expect(!!result.pages[0]?.html).toBe(allowed);
    expect(result.cacheSeconds).toBe(0);
    expect((await publicFetch(new URL(home))).privateResponse).toBe(true);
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
