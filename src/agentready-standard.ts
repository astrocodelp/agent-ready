import type { SiteSignals } from "./site-crawl.js";
import type { PageSummary, SiteFinding } from "./site-evidence.js";

/** AgentReady v2.0.1 conformance checks (https://www.agentready.org). */
export const STANDARD_VERSION = "2.0.1";
export const STANDARD_SOURCE = "https://www.agentready.org";

export type StandardLevel = "MUST" | "SHOULD" | "MAY";
export type StandardCategory = "find" | "read" | "act";
export type StandardStatus = "pass" | "fail" | "partial" | "unverified" | "not-applicable";

export interface StandardCheck {
  id: string;
  category: StandardCategory;
  level: StandardLevel;
  title: string;
  status: StandardStatus;
  evidence: string;
}

export interface StandardReport {
  version: string;
  source: string;
  checks: StandardCheck[];
  summary: {
    pass: number;
    partial: number;
    fail: number;
    unverified: number;
    notApplicable: number;
    mustFail: string[];
    mustUnverified: string[];
    conforms: boolean;
  };
}

export interface StandardInput {
  entry: string;
  summaries: PageSummary[];
  findings: SiteFinding[];
  signals: SiteSignals;
}

const titles: Record<string, string> = {
  "AR-FIND-01": "Do not block agent and crawler access to public content",
  "AR-FIND-02": "Publish answers on a canonical first-party docs page",
  "AR-FIND-03": "List pages in a sitemap.xml referenced from robots.txt",
  "AR-FIND-04": "Publish an AI Catalog at /.well-known/ai-catalog.json",
  "AR-READ-01": "Put the answer in the initial HTML",
  "AR-READ-02": "Return accurate HTTP status codes",
  "AR-READ-03": "Serve the homepage as raw HTML with real links",
  "AR-READ-04": "Make docs pages answer the tasks users bring to agents",
  "AR-READ-05": "Fence and language-tag code snippets",
  "AR-READ-06": "Link discovery files from content agents already visit",
  "AR-READ-07": "Ship a lean, described llms.txt",
  "AR-READ-08": "Carry JSON-LD on key pages, starting with the homepage",
  "AR-READ-09": "Advertise a markdown mirror",
  "AR-READ-11": "Publish pricing as text on a first-party page",
  "AR-ACT-01": "Make authentication completable by an agent",
  "AR-ACT-02": "Describe the public API with OpenAPI",
  "AR-ACT-03": "Expose an MCP server over Streamable HTTP at /mcp",
  "AR-ACT-04": "Ship an MCP server card",
  "AR-ACT-05": "Offer an MCP Apps view",
  "AR-ACT-06": "Publish SDKs and a CLI",
  "AR-ACT-07": "Register WebMCP tools on document.modelContext",
  "AR-ACT-08": "Let agents pay (x402, MPP, UCP or ACP)",
  "AR-ACT-09": "Serve an NLWeb /ask endpoint",
  "AR-ACT-10": "Expose an MCP server or a CLI to act through",
};

const levels: Record<string, StandardLevel> = {
  "AR-FIND-01": "MUST", "AR-FIND-02": "SHOULD", "AR-FIND-03": "SHOULD", "AR-FIND-04": "MAY",
  "AR-READ-01": "MUST", "AR-READ-02": "MUST", "AR-READ-03": "SHOULD", "AR-READ-04": "SHOULD",
  "AR-READ-05": "SHOULD", "AR-READ-06": "SHOULD", "AR-READ-07": "SHOULD", "AR-READ-08": "SHOULD",
  "AR-READ-09": "MAY", "AR-READ-11": "SHOULD",
  "AR-ACT-01": "SHOULD", "AR-ACT-02": "SHOULD", "AR-ACT-03": "SHOULD", "AR-ACT-04": "MAY",
  "AR-ACT-05": "MAY", "AR-ACT-06": "SHOULD", "AR-ACT-07": "SHOULD", "AR-ACT-08": "MAY",
  "AR-ACT-09": "MAY", "AR-ACT-10": "MUST",
};

const order = [
  "AR-FIND-01", "AR-FIND-02", "AR-FIND-03", "AR-FIND-04",
  "AR-READ-01", "AR-READ-02", "AR-READ-03", "AR-READ-04", "AR-READ-05",
  "AR-READ-06", "AR-READ-07", "AR-READ-08", "AR-READ-09", "AR-READ-11",
  "AR-ACT-01", "AR-ACT-02", "AR-ACT-03", "AR-ACT-04", "AR-ACT-05",
  "AR-ACT-06", "AR-ACT-07", "AR-ACT-08", "AR-ACT-09", "AR-ACT-10",
] as const;

const docsPath = /\/(?:docs?|documentation|guides?|help|library|quickstart|reference|api-docs)(?:\/|$)/i;

function probe(signals: SiteSignals, key: keyof SiteSignals): StandardStatus {
  const value = signals[key];
  if (value === "found") return "pass";
  if (value === "absent" || value === "missing") return "fail";
  if (value === "unavailable") return "unverified";
  return "unverified";
}

function optionalProbe(signals: SiteSignals, key: keyof SiteSignals): StandardStatus {
  const value = signals[key];
  if (value === "found") return "pass";
  if (value === "unverified" || value === "unavailable") return "unverified";
  return "not-applicable";
}

export function evaluateStandard({ entry, summaries, signals }: StandardInput): StandardReport {
  const checked = summaries.filter(page => page.status === "checked");
  const entryPage = summaries.find(page => page.url === entry)
    ?? checked.find(page => new URL(page.url).pathname === new URL(entry).pathname)
    ?? checked[0];
  const docsPages = summaries.filter(page => docsPath.test(new URL(page.url).pathname));
  const checkedDocs = docsPages.filter(page => page.status === "checked" && (page.title || page.h1.length || page.description));
  const typesPages = checked.filter(page => page.types.length);
  const offers = checked.flatMap(page => page.offers);
  const buyLinks = checked.flatMap(page => page.links.filter(link => link.kind !== "contact"));
  const acts = offers.length > 0 || buyLinks.length > 0;
  const codeBlocks = checked.reduce((total, page) => total + (page.codeBlocks ?? 0), 0);
  const taggedCodeBlocks = checked.reduce((total, page) => total + (page.taggedCodeBlocks ?? 0), 0);
  const discoveryLinks = checked.flatMap(page => page.discoveryLinks ?? []);
  const linkedDiscovery = discoveryLinks.length > 0 || signals.aiCatalogLinked;
  const hasDiscovery = signals.llmsTxt === "found" || signals.aiCatalog === "found" ||
    signals.openapi === "found" || signals.agentCard === "found" || signals.markdownMirror === "found";
  const unverifiedDiscovery = [signals.llmsTxt, signals.aiCatalog, signals.openapi, signals.agentCard, signals.markdownMirror].includes("unverified");
  const pricing = checked.some(page => page.pricingText || page.offers.some(offer => offer.price !== null));
  const sdkCli = checked.some(page => page.sdkCli);
  const agentPayment = checked.some(page => page.agentPayment);
  const mcp = signals.mcp === "found";
  const actEvidence = "No product or action surface was found; AR-ACT applies only to products agents are expected to act on.";

  const check = (id: typeof order[number], status: StandardStatus, evidence: string): StandardCheck => ({
    id, category: id.startsWith("AR-FIND") ? "find" : id.startsWith("AR-READ") ? "read" : "act",
    level: levels[id]!, title: titles[id]!, status, evidence,
  });

  const checks: StandardCheck[] = [
    check("AR-FIND-01",
      signals.blockedBots.length ? "fail" : signals.robots === "unavailable" ? "unverified" : "pass",
      signals.blockedBots.length
        ? "robots.txt blocks: " + signals.blockedBots.join(", ") + "."
        : signals.robots === "unavailable"
          ? "robots.txt could not be read, so crawler access could not be confirmed."
          : "robots.txt allows crawlers and no tracked AI crawler is disallowed. Bot protection at the network layer is not tested."),
    check("AR-FIND-02",
      checkedDocs.length ? "pass" : docsPages.length ? "unverified" : "fail",
      checkedDocs.length
        ? "Docs page found in the sample: " + checkedDocs[0]!.url
        : docsPages.length
          ? "A docs page was discovered but could not be checked."
          : "No first-party docs page was found in the checked sample."),
    check("AR-FIND-03",
      signals.sitemap === "found"
        ? (signals.sitemapInRobots ? "pass" : "partial")
        : signals.sitemap === "unverified" ? "unverified" : "fail",
      signals.sitemap === "found"
        ? (signals.sitemapInRobots
          ? "A readable sitemap is referenced from robots.txt."
          : "A readable sitemap was found, but robots.txt does not reference it.")
        : signals.sitemap === "unverified"
          ? "The sitemap could not be checked this time."
          : "No readable sitemap was found in robots.txt or at /sitemap.xml."),
    check("AR-FIND-04", optionalProbe(signals, "aiCatalog"),
      signals.aiCatalog === "found"
        ? "AI Catalog found at /.well-known/ai-catalog.json" + (signals.aiCatalogLinked ? " and linked from the page." : " (not linked from the checked pages).")
        : signals.aiCatalog === "absent"
          ? "No AI Catalog published (optional)."
          : "The AI Catalog could not be checked this time."),
    check("AR-READ-01",
      !checked.length ? "fail" : entryPage?.javascriptShell ? "fail" : "pass",
      !checked.length
        ? "No readable HTML page was returned."
        : entryPage?.javascriptShell
          ? "The page looks like a JavaScript app shell with little or no visible content in the initial HTML."
          : "The checked pages return visible content in the initial HTML without running scripts."),
    check("AR-READ-02",
      signals.notFoundStatus === "404" ? "pass" : signals.notFoundStatus === "200" ? "fail" : "unverified",
      signals.notFoundStatus === "404"
        ? "A missing path returned 404/410."
        : signals.notFoundStatus === "200"
          ? "A missing path returned HTTP 200 (soft 404), so agents cannot distinguish dead URLs from live pages."
          : "The missing-path status could not be verified."),
    check("AR-READ-03",
      entryPage?.status !== "checked" ? "fail" : "pass",
      entryPage?.status === "checked"
        ? "The homepage was returned as raw HTML with visible headings, links or offers."
        : "The homepage could not be read as raw HTML."),
    check("AR-READ-04",
      checkedDocs.length ? "pass" : docsPages.length ? "partial" : "fail",
      checkedDocs.length
        ? "Docs pages in the sample contain readable answers."
        : docsPages.length
          ? "Docs pages were discovered but not all could be read."
          : "No docs page was checked, so docs answers could not be verified."),
    check("AR-READ-05",
      codeBlocks === 0 ? "not-applicable" : taggedCodeBlocks === codeBlocks ? "pass" : taggedCodeBlocks ? "partial" : "fail",
      codeBlocks === 0
        ? "No code snippets were found on the checked pages."
        : `${taggedCodeBlocks} of ${codeBlocks} code blocks are fenced and language-tagged.`),
    check("AR-READ-06",
      linkedDiscovery ? "pass" : hasDiscovery ? "partial" : unverifiedDiscovery ? "unverified" : "not-applicable",
      linkedDiscovery
        ? "Discovery files are linked from checked content: " + [...new Set(discoveryLinks)].slice(0, 4).join(", ") + (signals.aiCatalogLinked ? " (AI Catalog link)" : "") + "."
        : hasDiscovery
          ? "Discovery files exist but none are linked from the checked pages."
          : unverifiedDiscovery
            ? "Discovery files could not be checked this time."
            : "No discovery files were found to link (optional)."),
    check("AR-READ-07", probe(signals, "llmsTxt"),
      signals.llmsTxt === "found"
        ? "llms.txt found at /llms.txt."
        : signals.llmsTxt === "absent"
          ? "No readable /llms.txt was found."
          : "llms.txt could not be checked this time."),
    check("AR-READ-08",
      entryPage?.types.length ? "pass" : typesPages.length ? "partial" : "fail",
      entryPage?.types.length
        ? "JSON-LD found on the homepage: " + entryPage.types.slice(0, 5).join(", ") + "."
        : typesPages.length
          ? `JSON-LD is present on ${typesPages.length} checked page(s), but not the homepage.`
          : "No JSON-LD was found on the checked pages."),
    check("AR-READ-09", optionalProbe(signals, "markdownMirror"),
      signals.markdownMirror === "found"
        ? "A markdown mirror is advertised via <link rel=\"alternate\" type=\"text/markdown\"> or a Link header."
        : signals.markdownMirror === "absent"
          ? "No markdown mirror advertised (optional)."
          : "The markdown mirror could not be checked this time."),
    check("AR-READ-11",
      pricing ? "pass" : offers.length ? "partial" : "not-applicable",
      pricing
        ? "Pricing or priced offers are published as text in the HTML."
        : offers.length
          ? "Offers were found without readable prices."
          : "No pricing was found in the checked sample (optional for informational sites)."),
    check("AR-ACT-01", !acts ? "not-applicable" : probe(signals, "oauth"),
      !acts ? actEvidence : signals.oauth === "found"
        ? "OAuth metadata found under /.well-known."
        : signals.oauth === "absent"
          ? "No OAuth metadata found under /.well-known."
          : "OAuth metadata could not be checked this time."),
    check("AR-ACT-02", !acts ? "not-applicable" : probe(signals, "openapi"),
      !acts ? actEvidence : signals.openapi === "found"
        ? "OpenAPI contract found at /openapi.json."
        : signals.openapi === "absent"
          ? "No /openapi.json was found."
          : "The OpenAPI contract could not be checked this time."),
    check("AR-ACT-03", !acts ? "not-applicable" : probe(signals, "mcp"),
      !acts ? actEvidence : signals.mcp === "found"
        ? "MCP discovery was found (/.well-known/mcp.json, a rel=\"mcp\" link, or both)."
        : signals.mcp === "absent"
          ? "No MCP discovery was found."
          : "MCP discovery could not be checked this time."),
    check("AR-ACT-04", !acts ? "not-applicable" : optionalProbe(signals, "serverCard"),
      !acts ? actEvidence : signals.serverCard === "found"
        ? "MCP server card found at /mcp/server-card."
        : signals.serverCard === "absent"
          ? "No MCP server card found (optional)."
          : "The MCP server card could not be checked this time."),
    check("AR-ACT-05", "not-applicable", "MCP Apps views (ui:// resources) are not checked automatically."),
    check("AR-ACT-06", !acts ? "not-applicable" : sdkCli ? "pass" : "fail",
      !acts ? actEvidence : sdkCli
        ? "SDK or CLI install links were found on the checked pages."
        : "No SDK or CLI install links were found."),
    check("AR-ACT-07", !acts ? "not-applicable" : probe(signals, "webmcp"),
      !acts ? actEvidence : signals.webmcp === "found"
        ? "WebMCP tools were found in the page source."
        : signals.webmcp === "absent"
          ? "No WebMCP tools were found in the page source."
          : "WebMCP tools could not be checked this time."),
    check("AR-ACT-08", !acts ? "not-applicable" : agentPayment ? "pass" : "not-applicable",
      !acts ? actEvidence : agentPayment
        ? "Agent payment signals (x402, MPP, UCP, ACP or Stripe Link) were found."
        : "No agent payment method detected (optional)."),
    check("AR-ACT-09", !acts ? "not-applicable" : optionalProbe(signals, "nlweb"),
      !acts ? actEvidence : signals.nlweb === "found"
        ? "NLWeb /ask endpoint responded."
        : signals.nlweb === "absent"
          ? "No NLWeb /ask endpoint found (optional)."
          : "The NLWeb /ask endpoint could not be checked this time."),
    check("AR-ACT-10", !acts ? "not-applicable" : mcp || sdkCli ? "pass" : "fail",
      !acts ? actEvidence : mcp || sdkCli
        ? "At least one agent interface was found (MCP discovery or an SDK/CLI)."
        : "No MCP server or CLI was found, so agents have no interface to complete a task."),
  ];

  const summary = {
    pass: checks.filter(item => item.status === "pass").length,
    partial: checks.filter(item => item.status === "partial").length,
    fail: checks.filter(item => item.status === "fail").length,
    unverified: checks.filter(item => item.status === "unverified").length,
    notApplicable: checks.filter(item => item.status === "not-applicable").length,
    mustFail: checks.filter(item => item.level === "MUST" && item.status === "fail").map(item => item.id),
    mustUnverified: checks.filter(item => item.level === "MUST" && item.status === "unverified").map(item => item.id),
    conforms: false,
  };
  summary.conforms = summary.mustFail.length === 0;

  return {
    version: STANDARD_VERSION,
    source: STANDARD_SOURCE,
    checks,
    summary,
  };
}
