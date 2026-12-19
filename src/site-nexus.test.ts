import { describe, expect, it } from "vitest";
import type { SiteSignals } from "./site-crawl.js";
import type { PageSummary } from "./site-evidence.js";
import { buildPrompt, parseReview, rulePillars, type Pillars, type ReviewInput } from "./site-nexus.js";

const origin = "https://shop.example";
const signals: SiteSignals = {
  robots: "found", sitemap: "found", llmsTxt: "absent", promptTxt: "absent", agentCard: "absent",
  mcp: "absent", webmcp: "absent", aiCatalog: "absent", openapi: "absent", oauth: "absent",
  serverCard: "absent", nlweb: "absent", markdownMirror: "absent", sitemapInRobots: true,
  aiCatalogLinked: false, notFoundStatus: "404", blockedBots: [],
};
const page = (path: string, extra: Partial<PageSummary> = {}): PageSummary => ({
  url: origin + path, status: "checked", title: "Page " + path, description: "", organization: "", h1: [], h2: [],
  types: [], offers: [], links: [], notes: [], noindex: false, ...extra,
});
const input = (summaries: PageSummary[], extra: Partial<ReviewInput> = {}): ReviewInput =>
  ({ entry: origin + "/", summaries, findings: [], signals, ...extra });
const fallback: Pillars = {
  discover: { verdict: "fail", summary: "rules discover" }, list: { verdict: "fail", summary: "rules list" }, buy: { verdict: "fail", summary: "rules buy" },
};
const valid = (extra: object = {}) => ({
  discover: { verdict: "pass", summary: "ok" }, list: { verdict: "partial", summary: "some" }, buy: { verdict: "fail", summary: "none" },
  fixes: [], ...extra,
});
const crawled = new Set([origin + "/", origin + "/a"]);

describe("rule-based pillars", () => {
  it("always produces all three pillars, even with nothing readable", () => {
    for (const summaries of [[], [page("/", { status: "skipped", reason: "Blocked." })]]) {
      const pillars = rulePillars(input(summaries));
      expect(pillars.discover.verdict).toBe("fail");
      expect(pillars.list.verdict).toBe("fail");
      expect(pillars.buy.verdict).toBe("fail");
    }
  });

  it("passes a site that lists priced offers tied to a cart or booking action", () => {
    const home = page("/", { types: ["Organization"], offers: [{ name: "Kit", price: "25", currency: "AED", action: "cart" }],
      links: [{ kind: "cart", label: "Cart", href: origin + "/cart" }] });
    const pillars = rulePillars(input([home]));
    expect(pillars).toMatchObject({ discover: { verdict: "pass" }, list: { verdict: "pass" }, buy: { verdict: "pass" } });
    expect(pillars.buy.summary).toBe("Agents can reach checkout or booking from your offers.");
    expect(pillars.discover.summary).toBe("Your page is readable. Your sitemap is in place. No llms.txt was found.");
    expect(pillars.list.summary).toBe("Your offer has a price.");
  });

  it("explains cart links that are not tied to an offer in plain sentences", () => {
    const links = ["/cart", "/book", "/checkout"].map(path => ({ kind: "cart" as const, label: "Go", href: origin + path }));
    const pillars = rulePillars(input([page("/", { links })]));
    expect(pillars.buy).toEqual({ verdict: "partial", summary: "We found 3 cart or booking links, but none are tied to a specific product or price." });
    expect(rulePillars(input([page("/")])).buy.summary).toBe("No cart, checkout, booking or quote link found.");
  });

  it("describes discovery in plain English and treats an unverified sitemap as unclear, not missing", () => {
    const two = [page("/", { types: ["Organization"] }), page("/a", { types: ["Organization"] })];
    expect(rulePillars(input(two, { signals: { ...signals, llmsTxt: "found" } })).discover)
      .toEqual({ verdict: "pass", summary: "All 2 pages are readable. Your sitemap and llms.txt are in place." });
    const unclear = rulePillars(input(two, { signals: { ...signals, sitemap: "unverified" } })).discover;
    expect(unclear.verdict).toBe("partial");
    expect(unclear.summary).toContain("We couldn't read your sitemap this time.");
    expect(unclear.summary).not.toMatch(/No sitemap/);
    for (const text of Object.values(rulePillars(input(two))).map(item => item.summary)) expect(text).not.toMatch(/;|\byes\b|\bno\b$/);
  });

  it("marks partial and fail states from missing prices, conflicts and blocked crawlers", () => {
    const home = page("/", { offers: [{ name: "Kit", price: null, currency: null, action: null }],
      links: [{ kind: "contact", label: "Contact", href: origin + "/contact" }] });
    const pillars = rulePillars(input([home], { signals: { ...signals, blockedBots: ["GPTBot"] } }));
    expect(pillars.discover.verdict).toBe("partial");
    expect(pillars.discover.summary).toContain("GPTBot");
    expect(pillars.list.verdict).toBe("partial");
    expect(pillars.buy.verdict).toBe("partial");
    expect(Object.values(pillars).every(item => item.summary.length <= 200)).toBe(true);
  });
});

describe("review validation", () => {
  it("accepts a well-formed reply, including fenced JSON", () => {
    const reply = valid({ fixes: [{ title: "Fix", why: "Because.", pages: [origin + "/a"], severity: "low" }] });
    for (const raw of [JSON.stringify(reply), "```json\n" + JSON.stringify(reply) + "\n```"]) {
      expect(parseReview(raw, crawled, fallback)?.fixes).toEqual([{ title: "Fix", why: "Because.", pages: [origin + "/a"], severity: "low" }]);
    }
  });

  it("rejects invalid JSON, non-objects and replies with no valid pillar", () => {
    for (const raw of ["", "nope", "[]", '{"discover":', JSON.stringify({ discover: { verdict: "great", summary: "x" } })])
      expect(parseReview(raw, crawled, fallback)).toBeNull();
  });

  it("replaces an invalid pillar with the rule-based one and drops overlong or unsafe text", () => {
    const review = parseReview(JSON.stringify(valid({
      list: { verdict: "excellent", summary: "x" },
      buy: { verdict: "pass", summary: "y".repeat(201) },
      fixes: [
        { title: "<b>bold</b>", why: "x", pages: [], severity: "low" },
        { title: "Fine", why: "z".repeat(301), pages: [], severity: "low" },
        { title: "Kept", why: "ok", pages: [], severity: "medium" },
      ],
    })), crawled, fallback);
    expect(review?.pillars.discover.summary).toBe("ok");
    expect(review?.pillars.list).toEqual(fallback.list);
    expect(review?.pillars.buy).toEqual(fallback.buy);
    expect(review?.fixes.map(fix => fix.title)).toEqual(["Kept"]);
  });

  it("limits fixes to six and removes URLs outside the crawl", () => {
    const fixes = Array.from({ length: 9 }, (_, i) => ({ title: "Fix " + i, why: "w", pages: [origin + "/a", "https://x.example/" + i], severity: "high" }));
    const review = parseReview(JSON.stringify(valid({ fixes })), crawled, fallback);
    expect(review?.fixes).toHaveLength(6);
    expect(review?.fixes.every(fix => fix.pages.length === 1 && fix.pages[0] === origin + "/a")).toBe(true);
  });
});

describe("evidence prompt", () => {
  it("stays within the size cap for 21 busy pages and never includes more than public page data", () => {
    const busy = (i: number) => page("/products/" + i, {
      title: "T".repeat(300), description: "D".repeat(500), h1: ["H".repeat(200), "I".repeat(200)], h2: Array(8).fill("S".repeat(100)),
      types: Array(10).fill("Product"), notes: ["N".repeat(200)],
      offers: Array.from({ length: 8 }, (_, n) => ({ name: "Offer " + n + "x".repeat(100), price: "10.00", currency: "USD", action: "buy" as const })),
      links: [{ kind: "cart" as const, label: "Cart", href: origin + "/cart" }, { kind: "booking" as const, label: "Book", href: origin + "/book" }],
    });
    const summaries = Array.from({ length: 21 }, (_, i) => busy(i));
    const prompt = buildPrompt(input(summaries));
    expect(prompt.length).toBeLessThanOrEqual(20_000);
    expect(prompt).toContain(origin + "/products/20");
    expect(prompt).not.toMatch(/cookie|set-cookie|authorization/i);
  });
});
