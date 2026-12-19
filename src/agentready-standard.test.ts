import { describe, expect, it } from "vitest";
import { evaluateStandard, STANDARD_VERSION } from "./agentready-standard.js";
import type { SiteSignals } from "./site-crawl.js";
import type { PageSummary } from "./site-evidence.js";

const origin = "https://shop.example";
const signals = (overrides: Partial<SiteSignals> = {}): SiteSignals => ({
  robots: "found", sitemap: "found", llmsTxt: "found", promptTxt: "found", agentCard: "found",
  mcp: "found", webmcp: "found", aiCatalog: "found", openapi: "found", oauth: "found",
  serverCard: "found", nlweb: "found", markdownMirror: "found", sitemapInRobots: true,
  aiCatalogLinked: true, notFoundStatus: "404", blockedBots: [], ...overrides,
});
const page = (path: string, extra: Partial<PageSummary> = {}): PageSummary => ({
  url: origin + path, status: "checked", title: "Page " + path, description: "", organization: "",
  h1: [], h2: [], types: [], offers: [], links: [], notes: [], noindex: false,
  codeBlocks: 0, taggedCodeBlocks: 0, markdownMirror: false, aiCatalogLink: false,
  discoveryLinks: [], javascriptShell: false, pricingText: false, sdkCli: false, agentPayment: false,
  ...extra,
});
const run = (summaries: PageSummary[], overrides: Partial<SiteSignals> = {}) =>
  evaluateStandard({ entry: origin + "/", summaries, findings: [], signals: signals(overrides) });

describe("AgentReady v2.0.1 standard", () => {
  it("passes every applicable check for a conforming site", () => {
    const pages = [
      page("/", { types: ["Organization", "WebSite"], pricingText: true, discoveryLinks: ["/llms.txt", "/openapi.json"], codeBlocks: 2, taggedCodeBlocks: 2,
        offers: [{ name: "Kit", price: "25", currency: "AED", action: "buy" }], sdkCli: true, agentPayment: true }),
      page("/docs/quickstart", { types: ["TechArticle"], h1: ["Quickstart"] }),
    ];
    const report = run(pages);
    expect(report.version).toBe(STANDARD_VERSION);
    expect(report.source).toBe("https://www.agentready.org");
    expect(report.summary.mustFail).toEqual([]);
    expect(report.summary.mustUnverified).toEqual([]);
    expect(report.summary.conforms).toBe(true);
    expect(report.checks.filter(check => check.status !== "pass").map(check => [check.id, check.status]))
      .toEqual([["AR-ACT-05", "not-applicable"]]);
    expect(report.checks.map(check => check.id)).toContain("AR-ACT-10");
    expect(report.checks.some(check => check.id === "AR-READ-10")).toBe(false);
  });

  it("flags MUST failures: blocked crawlers, soft 404s, JS-only pages and no acting interface", () => {
    const pages = [
      page("/", { offers: [{ name: "Kit", price: "25", currency: "AED", action: "buy" }] }),
    ];
    const report = run(pages, {
      blockedBots: ["GPTBot"], notFoundStatus: "200", mcp: "absent", webmcp: "absent",
      oauth: "absent", openapi: "absent",
    });
    pages[0]!.javascriptShell = true;
    const withShell = run(pages, { blockedBots: ["GPTBot"], notFoundStatus: "200", mcp: "absent", webmcp: "absent", oauth: "absent", openapi: "absent" });
    expect(withShell.summary.mustFail.sort()).toEqual(["AR-ACT-10", "AR-FIND-01", "AR-READ-01", "AR-READ-02"]);
    expect(withShell.summary.conforms).toBe(false);
    expect(withShell.checks.find(check => check.id === "AR-READ-02")?.evidence).toContain("soft 404");
    expect(report.summary.mustFail).toContain("AR-FIND-01");
  });

  it("marks optional MAY checks not applicable and skips AR-ACT for informational sites", () => {
    const report = run([page("/", { types: ["Organization"], h1: ["About us"] })], {
      aiCatalog: "absent", serverCard: "absent", nlweb: "absent", markdownMirror: "absent",
      openapi: "absent", oauth: "absent", mcp: "absent", webmcp: "absent",
    });
    const byId = Object.fromEntries(report.checks.map(check => [check.id, check]));
    expect(byId["AR-FIND-04"]?.status).toBe("not-applicable");
    expect(byId["AR-ACT-01"]?.status).toBe("not-applicable");
    expect(byId["AR-ACT-10"]?.status).toBe("not-applicable");
    expect(byId["AR-ACT-10"]?.evidence).toContain("only to products agents are expected to act on");
  });

  it("keeps unverified probes separate from failures", () => {
    const report = run([page("/", { types: ["Organization"], pricingText: true })], {
      sitemap: "unverified", llmsTxt: "unverified", oauth: "unverified", notFoundStatus: "unverified",
      openapi: "absent", mcp: "absent", webmcp: "absent",
    });
    const byId = Object.fromEntries(report.checks.map(check => [check.id, check]));
    expect(byId["AR-FIND-03"]?.status).toBe("unverified");
    expect(byId["AR-READ-07"]?.status).toBe("unverified");
    expect(byId["AR-READ-02"]?.status).toBe("unverified");
    expect(report.summary.mustUnverified).toContain("AR-READ-02");
    expect(report.summary.mustFail).not.toContain("AR-READ-02");
  });
});
