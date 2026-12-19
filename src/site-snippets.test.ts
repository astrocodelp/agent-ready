import { describe, expect, it } from "vitest";
import type { SiteSignals } from "./site-crawl.js";
import type { PageSummary, SiteFinding } from "./site-evidence.js";
import type { AiFix } from "./site-nexus.js";
import { addSnippets } from "./site-snippets.js";

const origin = "https://bikes.example";
const signals: SiteSignals = {
  robots: "found", sitemap: "absent", llmsTxt: "absent", promptTxt: "absent", agentCard: "absent",
  mcp: "absent", webmcp: "absent", aiCatalog: "absent", openapi: "absent", oauth: "absent",
  serverCard: "absent", nlweb: "absent", markdownMirror: "absent", sitemapInRobots: false,
  aiCatalogLinked: false, notFoundStatus: "404", blockedBots: ["GPTBot", "ClaudeBot"],
};
const home: PageSummary = {
  url: origin + "/", status: "checked", title: "Spoke & Wheel | Bike repairs", description: "Repairs and tune-ups in Dubai.",
  organization: "Spoke & Wheel", h1: ["Spoke & Wheel"], h2: [], types: ["Organization"], offers: [], links: [], notes: [], noindex: false,
};
const tuneup: PageSummary = {
  ...home, url: origin + "/services/tune-up", title: "Bike tune-up", description: "", organization: "", h1: ["Bike tune-up"],
  offers: [{ name: "Bike tune-up", price: "180.00", currency: "AED", action: null }],
  links: [{ kind: "booking", label: "Book now", href: origin + "/book/tune-up" }],
};
const kit: PageSummary = { ...tuneup, url: origin + "/products/kit", title: "Repair kit", offers: [{ name: "Repair kit", price: null, currency: null, action: null }], links: [] };
const finding = (id: string, urls: string[], severity: SiteFinding["severity"] = "medium"): SiteFinding =>
  ({ id, category: "catalog", severity, title: id, fix: "", retest: "", urls, evidence: [] });
const run = (findings: SiteFinding[], fixes: AiFix[] = []) =>
  addSnippets({ entry: origin + "/", summaries: [home, tuneup, kit], findings, signals, fixes });

describe("deterministic fix snippets", () => {
  it("builds valid Organization JSON-LD from the crawled business name and description", () => {
    const { findings } = run([finding("seller", [home.url])]);
    const snippet = findings.find(f => f.id === "seller")!.snippet!;
    expect(snippet).toMatchObject({ file: "organization.json", lang: "json" });
    const data = JSON.parse(snippet.code);
    expect(data).toMatchObject({ "@type": "Organization", name: "Spoke & Wheel", url: origin + "/", description: "Repairs and tune-ups in Dubai." });
    expect(snippet.code).not.toContain("TODO");
    expect(data).not.toHaveProperty("logo");
    expect(data).not.toHaveProperty("sameAs");
    expect(snippet.where).toContain(home.url);
    expect(snippet.where).toContain("Add logo and sameAs if you have them.");
  });

  it("builds Product or Service Offer JSON-LD with detected prices and no placeholders where unknown", () => {
    const { findings, bundle } = run([finding("offer", [tuneup.url, kit.url])]);
    const data = JSON.parse(findings.find(f => f.id === "offer")!.snippet!.code);
    const item = data["@graph"][0];
    expect(item).toMatchObject({ "@type": "Service", name: "Bike tune-up", url: tuneup.url });
    expect(item.offers).toMatchObject({ price: "180.00", priceCurrency: "AED", seller: { name: "Spoke & Wheel" } });
    const files = bundle.filter(file => file.file.startsWith("jsonld/"));
    expect(files.map(file => file.file)).toEqual(["jsonld/services-tune-up.json", "jsonld/products-kit.json"]);
    const unknown = JSON.parse(files[1]!.code)["@graph"][0].offers;
    expect(unknown).not.toHaveProperty("price");
    expect(unknown).not.toHaveProperty("priceCurrency");
    expect(findings.find(f => f.id === "offer")!.snippet!.where).toBeDefined();
    for (const file of files) {
      expect(() => JSON.parse(file.code)).not.toThrow();
      expect(file.code).not.toContain("TODO");
    }
    const bare = run([finding("offer", [])]);
    for (const snippet of bare.bundle.filter(file => file.lang === "json")) expect(snippet.code).not.toContain("TODO");
  });

  it("adds a booking link hint that reuses the page's real link and offer name", () => {
    const { findings } = run([finding("route", [tuneup.url])]);
    const snippet = findings.find(f => f.id === "route")!.snippet!;
    expect(snippet.lang).toBe("html");
    expect(snippet.code).toContain('href="' + origin + '/book/tune-up"');
    expect(snippet.code).toContain("Book Bike tune-up");
    expect(snippet.code).toContain("180.00 AED");
  });

  it("adds llms.txt and sitemap.xml from the crawled pages and robots lines for blocked crawlers", () => {
    const { findings, bundle } = run([]);
    expect(findings.map(f => f.id).sort()).toEqual(["llms-txt", "robots-ai", "sitemap"]);
    const byFile = Object.fromEntries(bundle.map(file => [file.file, file.code]));
    expect(byFile["llms.txt"]).toContain("# Spoke & Wheel");
    expect(byFile["llms.txt"]).toContain(`[Bike tune-up](${tuneup.url}): Bike tune-up (180.00 AED)`);
    expect(byFile["sitemap.xml"]).toContain(`<loc>${tuneup.url}</loc>`);
    expect(byFile["sitemap.xml"]).toContain(`<loc>${origin}/</loc>`);
    expect(byFile["robots-additions.txt"]).toContain("User-agent: *\nAllow: /");
    expect(byFile["robots-additions.txt"]).toContain("Sitemap: " + origin + "/sitemap.xml");
    expect(findings.find(f => f.id === "robots-ai")!.fix).toContain("Allow these crawlers");
  });

  it("omits site-level findings when the site already provides them", () => {
    const { findings } = addSnippets({
      entry: origin + "/", summaries: [home], findings: [], fixes: [],
      signals: { ...signals, sitemap: "found", llmsTxt: "found", blockedBots: [] },
    });
    expect(findings).toEqual([]);
  });

  it("never reports a missing sitemap, llms.txt or snippet when the read was merely unverified", () => {
    const result = addSnippets({
      entry: origin + "/", summaries: [home], findings: [], fixes: [],
      signals: { ...signals, sitemap: "unverified", llmsTxt: "unverified", agentCard: "unverified", blockedBots: [] },
    });
    expect(result.findings).toEqual([]);
    expect(result.bundle.map(file => file.file)).not.toContain("sitemap.xml");
    expect(result.bundle.map(file => file.file)).not.toContain("llms.txt");
  });

  it("maps model fixes to the closest snippet kind without letting the model write code", () => {
    const fixes: AiFix[] = [
      { title: "Publish an llms.txt", why: "Agents need a guide.", pages: [], severity: "low" },
      { title: "Add a booking link", why: "Buyers cannot act.", pages: [tuneup.url], severity: "high" },
      { title: "State prices", why: "Offers lack them.", pages: [kit.url], severity: "high" },
      { title: "Clarify things", why: "Vague.", pages: [], severity: "low" },
    ];
    const result = run([finding("price", [kit.url])], fixes).fixes;
    expect(result.map(fix => fix.snippet?.file)).toEqual(["llms.txt", "links/services-tune-up.html", "jsonld/products-kit.json", undefined]);
  });

  it("drops model fixes that claim a discovered or unverified site file is missing", () => {
    const fixes: AiFix[] = [
      { title: "Publish a sitemap and llms.txt", why: "No sitemap or llms.txt was found.", pages: [], severity: "high" },
      { title: "Publish a prompt.txt", why: "No prompt.txt was found.", pages: [], severity: "low" },
      { title: "Add product URLs to your sitemap", why: "Your sitemap is missing product URLs.", pages: [], severity: "medium" },
    ];
    for (const state of ["found", "unverified"] as const) {
      const result = addSnippets({
        entry: origin + "/", summaries: [home], findings: [], fixes,
        signals: { ...signals, sitemap: state, llmsTxt: state, promptTxt: state, blockedBots: [] },
      });
      expect(result.fixes.map(fix => fix.title)).toEqual(["Add product URLs to your sitemap"]);
      expect(result.fixes[0]?.snippet?.file).toBe("sitemap.xml");
    }
  });

  it("returns one deduplicated bundle file per path", () => {
    const { bundle } = run([finding("offer", [tuneup.url]), finding("price", [tuneup.url]), finding("scope", [tuneup.url])]);
    const files = bundle.map(file => file.file);
    expect(new Set(files).size).toBe(files.length);
    expect(files.filter(file => file === "jsonld/services-tune-up.json")).toHaveLength(1);
  });

  it("produces nothing when no page was readable", () => {
    const skipped = { ...home, status: "skipped" as const };
    const result = addSnippets({ entry: origin + "/", summaries: [skipped], findings: [], signals, fixes: [] });
    expect(result).toEqual({ findings: [], fixes: [], bundle: [] });
  });

  it("reports answer and training crawler blocks separately, with paths, and flags meaningless sitemap dates", () => {
    const flagged = addSnippets({
      entry: origin + "/", summaries: [home], findings: [], fixes: [],
      signals: {
        ...signals, sitemap: "found", blockedBots: ["OAI-SearchBot"], blockedTrainingBots: ["GPTBot"],
        blockedPaths: { "OAI-SearchBot": ["/pricing"], GPTBot: ["/"] },
        sitemapDates: { urls: 40, dated: 40, distinct: 1, newest: "2026-01-02" },
      },
    }).findings;
    const byId = (id: string) => flagged.find(item => item.id === id);
    expect(byId("robots-ai")).toMatchObject({ severity: "high", evidence: ["robots.txt blocks: OAI-SearchBot (/pricing)."] });
    expect(byId("robots-training")).toMatchObject({ severity: "low", evidence: ["robots.txt blocks: GPTBot (/)."] });
    expect(byId("sitemap-dates")?.evidence[0]).toContain("same last-modified date, 2026-01-02");
    expect(byId("robots-ai")?.snippet?.code).toContain("User-agent: *\nAllow: /");
    expect(byId("robots-ai")?.snippet?.code).not.toContain("User-agent: OAI-SearchBot");
    expect(byId("robots-ai")?.snippet?.code).not.toContain("GPTBot");
  });
});
