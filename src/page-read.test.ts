import { describe, expect, it } from "vitest";
import type { FetchResult, Fetcher } from "./fetcher.js";
import { normalizeAmount, readPublicPage, usableDescription } from "./page-read.js";

const ok = (body: string, extra: Partial<FetchResult> = {}): FetchResult => ({
  status: 200, contentType: "text/html; charset=utf-8", body, privateResponse: false, ...extra,
});
const missing: FetchResult = { status: 404, contentType: "text/plain", body: "", privateResponse: false };
const fake = (pages: Record<string, FetchResult>): Fetcher => async (url) => pages[url.href] ?? missing;

const jsonLd = `<html><head><title>Palm &amp; Dune</title>
<script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "Organization", name: "Palm & Dune" },
    { "@type": "Product", name: "Medjool gift box", description: "12 dates in a <b>tin</b>.",
      url: "/boxes/medjool", offers: { "@type": "Offer", price: "65.00", priceCurrency: "aed" } },
    { "@type": ["Product"], name: "Khalas gift box", offers: [{ "@type": "AggregateOffer", lowPrice: 90, priceCurrency: "AED" }] },
  ],
})}</script></head><body><h1>Shop</h1></body></html>`;

describe("readPublicPage", () => {
  it("extracts JSON-LD offers and site signals", async () => {
    const page = await readPublicPage("palm.example", fake({
      "https://palm.example/": ok(jsonLd, { privateResponse: true }),
      "https://palm.example/llms.txt": ok("# Palm\n> dates", { contentType: "text/plain" }),
    }), {});
    if ("error" in page) throw new Error(page.error);
    expect(page.origin).toBe("https://palm.example");
    expect(page.title).toBe("Palm & Dune");
    expect(page.signals).toEqual({ jsonLd: true, llmsTxt: true, sitemap: false });
    expect(page.offers).toEqual([
      { name: "Medjool gift box", description: "12 dates in a tin.", price: "65", currency: "AED",
        url: "https://palm.example/boxes/medjool", source: "json-ld" },
      { name: "Khalas gift box", description: "", price: "90", currency: "AED", url: null, source: "json-ld" },
    ]);
  });

  it("reads microdata products", async () => {
    const html = `<body><div itemscope itemtype="https://schema.org/Product"><h2 itemprop="name">Tune-up</h2>
      <div itemprop="offers" itemscope itemtype="https://schema.org/Offer"><meta itemprop="priceCurrency" content="EUR"><span itemprop="price" content="49.00">€49</span></div></div></body>`;
    const page = await readPublicPage("https://fix.example", fake({ "https://fix.example/": ok(html) }));
    if ("error" in page) throw new Error(page.error);
    expect(page.offers).toMatchObject([{ name: "Tune-up", price: "49", currency: "EUR", source: "microdata" }]);
    expect(page.signals.jsonLd).toBe(false);
  });

  it("falls back to headings and visible prices", async () => {
    const html = `<html><body><nav><a href="/">Home</a> AED 5</nav><main>
      <div class="card"><h3><a href="/p/1">Date gift box</a></h3><p>12 premium dates.</p><span>AED 180</span></div>
      <div class="card"><h3>Bike repair</h3><p>Full service</p><span>$49</span></div>
      <div class="card"><h3>Olive oil</h3><span>€12,00</span></div>
      </main></body></html>`;
    const page = await readPublicPage("https://shop.example/", fake({ "https://shop.example/": ok(html) }));
    if ("error" in page) throw new Error(page.error);
    expect(page.offers.map((o) => [o.name, o.price, o.currency, o.source])).toEqual([
      ["Date gift box", "180", "AED", "page-text"],
      ["Bike repair", "49", "USD", "page-text"],
      ["Olive oil", "12", "EUR", "page-text"],
    ]);
    expect(page.offers[0]).toMatchObject({ url: "https://shop.example/p/1", description: "12 premium dates." });
  });

  it("drops rating and variant noise as a description", async () => {
    const html = `<html><body><main>
      <div class="card"><h3>Wool Runner</h3><p>3.9 regular Black</p><span>$98</span></div>
      <div class="card"><h3>Tree Dasher</h3><p>4.4 oversized fit Black</p><span>$135</span></div>
      <div class="card"><h3>Slipper</h3><p>Soft</p><span>$60</span></div>
      </main></body></html>`;
    const page = await readPublicPage("https://shop.example/", fake({ "https://shop.example/": ok(html) }));
    if ("error" in page) throw new Error(page.error);
    expect(page.offers.map((o) => o.description)).toEqual(["", "", ""]);
    expect(usableDescription("Merino wool, machine washable")).toBe("Merino wool, machine washable");
    expect(usableDescription("4 stars")).toBe("");
  });

  it("rejects redirects to another site and follows same-site ones", async () => {
    const away = await readPublicPage("https://a.example", fake({
      "https://a.example/": { ...missing, status: 301, redirect: "https://evil.example/" },
    }));
    expect(away).toMatchObject({ error: expect.stringContaining("different website") });
    const same = await readPublicPage("https://a.example", fake({
      "https://a.example/": { ...missing, status: 301, redirect: "https://www.a.example/" },
      "https://www.a.example/": ok(jsonLd),
    }));
    expect(same).toMatchObject({ origin: "https://www.a.example" });
  });

  it("accepts pages that set cookies and reports plain errors", async () => {
    const page = await readPublicPage("https://c.example", fake({
      "https://c.example/": ok(jsonLd, { privateResponse: true, cacheSeconds: 0 }),
    }));
    expect(page).toHaveProperty("offers");
    expect(await readPublicPage("http://c.example", fake({}))).toHaveProperty("error");
    expect(await readPublicPage("https://c.example", fake({}))).toEqual({ error: expect.stringContaining("couldn't reach") });
    const broken: Fetcher = async () => { throw new Error("boom"); };
    expect(await readPublicPage("https://c.example", broken)).toHaveProperty("error");
    expect(await readPublicPage("https://127.0.0.1", fake({}))).toHaveProperty("error");
  });

  it("parses a truncated large page", async () => {
    const big = jsonLd + "x".repeat(300);
    const page = await readPublicPage("https://c.example", fake({ "https://c.example/": ok(big) }), { maxBytes: jsonLd.length + 10 });
    expect(page).toHaveProperty("offers");
  });

  it("normalizes amounts", () => {
    expect(normalizeAmount("12,00")).toBe("12");
    expect(normalizeAmount("1.299,50")).toBe("1299.50");
    expect(normalizeAmount("1,299.00")).toBe("1299");
    expect(normalizeAmount("1 299")).toBe("1299");
    expect(normalizeAmount("abc")).toBeNull();
  });
});
