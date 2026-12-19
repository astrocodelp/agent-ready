import { inspectCommerce, type CommerceDiagnostics, type PageFacts } from "./commerce.js";
import { checkedUrl, digest } from "./core/card.js";

export interface SitePage {
  url: string;
  title: string;
  status: "checked" | "skipped";
  reason?: string;
  offers: number;
  evidence: string[];
}

export interface SiteSnippet {
  file: string;
  lang: "html" | "json" | "text" | "xml";
  code: string;
  where: string;
}

export interface SummaryOffer {
  name: string;
  price: string | null;
  currency: string | null;
  action: "book" | "buy" | "quote" | null;
}

/** Public facts read from one page. Used to brief the reviewer and to prefill fixes. */
export interface PageSummary {
  url: string;
  status: "checked" | "skipped";
  reason?: string;
  title: string;
  description: string;
  organization: string;
  h1: string[];
  h2: string[];
  types: string[];
  offers: SummaryOffer[];
  links: PageFacts["links"];
  notes: string[];
  noindex: boolean;
  /** AgentReady v2.0.1 read/act evidence (optional for older fixtures). */
  codeBlocks?: number;
  taggedCodeBlocks?: number;
  markdownMirror?: boolean;
  aiCatalogLink?: boolean;
  discoveryLinks?: string[];
  javascriptShell?: boolean;
  pricingText?: boolean;
  sdkCli?: boolean;
  agentPayment?: boolean;
}

export interface SiteFinding {
  id: string;
  category: "catalog" | "journey" | "discovery";
  severity: "high" | "medium" | "low";
  title: string;
  fix: string;
  retest: string;
  urls: string[];
  evidence: string[];
  snippet?: SiteSnippet;
}

// Only these source-backed findings can be ranked by a reviewer. Keep the
// distinction between a demonstrated disagreement and a missing match.
const rules = {
  "price-conflict": {
    category: "catalog", severity: "high", title: "Buyers and agents see different prices",
    fix: "Confirm the current price with the seller. Publish the same amount and currency on the page and in the Offer.",
    retest: "Check the page again and compare both prices with the approved amount.",
  },
  "route-conflict": {
    category: "journey", severity: "high", title: "Buying links disagree",
    fix: "Point the visible action and the structured Offer URL to the same product, service or quote.",
    retest: "Check both links again and verify the selected item on staging before confirming anything.",
  },
  offer: {
    category: "catalog", severity: "medium", title: "We couldn’t find the offer in the page’s structured data",
    fix: "Give agents the same details buyers see. For example, if a bike tune-up costs AED 180, add that service, price and booking link to the page’s structured data.",
    retest: "Recheck the detail page and confirm the offer count matches the published items.",
  },
  identity: {
    category: "catalog", severity: "medium", title: "Offer identity is unclear",
    fix: "Give each offer a unique identifier and destination. Match its product or service name to one visible heading in the same section.",
    retest: "Check that each structured offer maps to exactly one visible item.",
  },
  price: {
    category: "catalog", severity: "medium", title: "Price or quote status is unclear",
    fix: "Publish the fixed amount and currency beside the item and in its Offer. For custom work, label the quote request clearly.",
    retest: "Recheck that a buyer can distinguish a fixed total from a quote, deposit or recurring rate.",
  },
  route: {
    category: "journey", severity: "medium", title: "Where can a buyer book or buy?",
    fix: "Put a link like “Book a repair” beside the price. Use the same link in the offer’s structured data.",
    retest: "Verify the destination on staging and check that the correct offer is selected.",
  },
  seller: {
    category: "catalog", severity: "medium", title: "Who’s selling this?",
    fix: "Use the same business name on the page and in the company details that agents read.",
    retest: "Recheck that the visible business and the structured seller agree.",
  },
  availability: {
    category: "journey", severity: "medium", title: "Availability needs review",
    fix: "Confirm availability with the seller. Update the action and the Offer together when the item becomes unavailable.",
    retest: "Check on staging that an unavailable item cannot be ordered.",
  },
  terms: {
    category: "journey", severity: "low", title: "Terms could not be matched",
    fix: "Link the applicable terms next to the offer and use the same public URL in termsOfService.",
    retest: "Read the linked terms and verify they apply to this item, then recheck the link.",
  },
  "thin-html": {
    category: "discovery", severity: "medium", title: "Page is nearly empty without JavaScript",
    fix: "Most AI crawlers don’t run JavaScript. Render the page’s text, prices and links on the server or as static HTML.",
    retest: "Fetch the page without JavaScript, for example with curl, and confirm the main text and prices are in the HTML.",
  },
  "canonical-elsewhere": {
    category: "discovery", severity: "low", title: "Canonical points to a different page",
    fix: "Set rel=canonical to the page’s own address unless it really duplicates the other page. A wrong canonical tells search and AI engines to use the other page instead.",
    retest: "View the page source and confirm the canonical link matches the page address.",
  },
  scope: {
    category: "catalog", severity: "low", title: "What’s included in the price?",
    fix: "Describe what the buyer receives in the visible listing and use the same description in the structured item.",
    retest: "Compare the included work or goods with the public description after the change.",
  },
} satisfies Record<string, Omit<SiteFinding, "id" | "urls" | "evidence">>;

type Rule = keyof typeof rules;
type Source = {
  url: string; html?: string; reason?: string; notes?: string[]; noindex?: boolean;
  thinText?: number; canonicalElsewhere?: string;
};
const rank = { high: 0, medium: 1, low: 2 };
const catalogPath = /\/(?:products?|services?|offers?|plans?|items?|shop|store|catalog|pricing|prices|p)(?:[/.-]|$)/i;
const itemPath = /\/(?:products?|services?|offers?|plans?|items?|p)\/[^/]+\/?$/i;

function inspect(url: URL, html: string, ignoreNoindex: boolean) {
  const audit: CommerceDiagnostics = { offers: [], ignoreNoindex };
  const report = inspectCommerce(html, url.href, audit);
  const notes = new Map<Rule, string>();
  const positive: string[] = [];
  if (audit.duplicateIds) {
    notes.set("identity", "More than one structured definition uses the same identifier.");
  } else if (!audit.skipped) {
    const commercial = report.offers.length || audit.hasItems || audit.hasBuyerLinks || catalogPath.test(url.pathname);
    if (!report.company && (commercial || url.pathname === "/")) {
      notes.set("seller", "No single structured company matched the visible seller.");
    }
    if (!report.offers.length) {
      const note = "No supported Schema.org Offer found in the initial HTML.";
      // Terms and other informational pages do not need their own offers.
      if (commercial) notes.set("offer", note);
      else positive.push(note);
      if (!audit.hasBuyerLinks && (audit.hasItems || itemPath.test(url.pathname))) {
        notes.set("route", "No booking, purchase or quote link recognized in the initial HTML.");
      }
    }
  }

  for (const [index, offer] of report.offers.entries()) {
    const detail = audit.offers[index]!;
    const label = `Offer ${index + 1} · `;
    const note = (rule: Rule, text: string) => {
      if (!notes.has(rule)) notes.set(rule, label + text);
    };
    if (detail.sellerConflict) note("seller", "Seller or provider reference did not match the company.");
    if (!detail.identity) note("identity", "No unique match between the offer, its item and its visible heading.");
    if (detail.availabilityConcern) note("availability", "The published status does not establish availability.");
    if (detail.priceConflict) note("price-conflict", detail.priceConflict);
    if (detail.route === "conflict") note("route-conflict", "The visible action and the Offer URL point to different destinations.");

    // A missing container would otherwise generate four more findings for
    // facts we could not tie to this specific item in the first place.
    if (!detail.identity) continue;
    if (!offer.price && !detail.priceConflict && !detail.quote) note("price", "No single matching fixed price or clear quote.");
    if (detail.route === "unclear") note("route", "No matching same-site action link.");
    if (!detail.terms) note("terms", "No matching terms link with a confirmed target.");
    if (!offer.description) note("scope", "No matching description of what is included.");
    if (offer.action) {
      const cost = offer.price && !/\d{8}/.test(offer.price) ? `${offer.currency} ${offer.price}` : "Published offer";
      const outcome = offer.action === "quote" ? "Quote link" : `${cost} and ${offer.action === "book" ? "booking" : "purchase"} link`;
      positive.push(label + outcome + " matched in HTML and JSON-LD.");
    }
  }
  return { audit, notes, positive, count: report.offers.length, offers: report.offers };
}

/** Inspect only the bounded initial HTML. Keep source text out of the report.
 * A hash of each checked document catches changed values even when the same
 * check still fails, including changes to terms and unconfirmed destinations. */
export function analyzeSite(inputs: Source[], deadline = Date.now() + 8_000) {
  const pages: SitePage[] = [];
  const summaries: PageSummary[] = [];
  const sources: string[] = [];
  const grouped = new Map<Rule, SiteFinding>();
  const seen = new Set<string>();
  for (const { url, html, reason, notes: crawlNotes = [], noindex = false, thinText, canonicalElsewhere } of inputs.slice(0, 20)) {
    const address = checkedUrl(url);
    if (seen.has(address.href)) continue;
    seen.add(address.href);
    const page: SitePage = { url: address.href, title: "", offers: 0, status: "skipped", evidence: [] };
    pages.push(page);
    const summary: PageSummary = {
      url: page.url, status: "skipped", title: "", description: "", organization: "", h1: [], h2: [],
      types: [], offers: [], links: [], notes: crawlNotes, noindex,
      codeBlocks: 0, taggedCodeBlocks: 0, markdownMirror: false, aiCatalogLink: false,
      discoveryLinks: [], javascriptShell: false, pricingText: false, sdkCli: false, agentPayment: false,
    };
    summaries.push(summary);
    if (reason || !html?.trim()) {
      page.reason = reason || "No public HTML was available.";
      summary.reason = page.reason;
      continue;
    }
    if (Date.now() >= deadline) {
      page.reason = "The analysis time limit was reached.";
      summary.reason = page.reason;
      continue;
    }
    let snapshot: ReturnType<typeof inspect>;
    try {
      snapshot = inspect(address, html, noindex);
    } catch {
      page.reason = "The page could not be parsed.";
      summary.reason = page.reason;
      continue;
    }
    const { audit, notes, positive, count, offers } = snapshot;
    if (audit.skipped) {
      page.reason = audit.skipped;
      summary.reason = page.reason;
      continue;
    }
    if (thinText !== undefined)
      notes.set("thin-html", `Only ${thinText} characters of readable text in the HTML before JavaScript runs.`);
    if (canonicalElsewhere) {
      let target = canonicalElsewhere;
      try { const parsed = new URL(target); target = parsed.origin + parsed.pathname; } catch { /* keep as read */ }
      notes.set("canonical-elsewhere", "rel=canonical names " + target.slice(0, 200) + ".");
    }
    if (audit.evidenceHash) sources.push(audit.evidenceHash);
    page.status = "checked";
    page.title = audit.title && !/[a-z\d_-]{32}/i.test(audit.title) ? audit.title : "";
    page.offers = count;
    const entries = [...notes].sort(([a], [b]) => rank[rules[a].severity] - rank[rules[b].severity]);
    const flags = [
      ...noindex ? ["The publisher marked this page noindex. Reported here, not skipped."] : [],
      ...crawlNotes,
      ...audit.capped ? ["Only the first 30 structured offers were reviewed."] : [],
    ];
    page.evidence = [...flags, ...entries.map(([, detail]) => detail), ...positive].slice(0, 6);
    const facts = audit.facts;
    summary.status = "checked";
    summary.title = page.title;
    summary.description = facts?.description ?? "";
    summary.organization = facts?.organization ?? "";
    summary.h1 = facts?.h1 ?? [];
    summary.h2 = facts?.h2 ?? [];
    summary.types = facts?.types ?? [];
    summary.links = facts?.links ?? [];
    summary.codeBlocks = facts?.codeBlocks ?? 0;
    summary.taggedCodeBlocks = facts?.taggedCodeBlocks ?? 0;
    summary.markdownMirror = facts?.markdownMirror ?? false;
    summary.aiCatalogLink = facts?.aiCatalogLink ?? false;
    summary.discoveryLinks = facts?.discoveryLinks ?? [];
    summary.javascriptShell = facts?.javascriptShell ?? false;
    summary.pricingText = facts?.pricingText ?? false;
    summary.sdkCli = facts?.sdkCli ?? false;
    summary.agentPayment = facts?.agentPayment ?? false;
    summary.offers = [
      ...offers.filter(offer => offer.name !== "Unverified offer")
        .map(offer => ({ name: offer.name, price: offer.price, currency: offer.currency, action: offer.action })),
    ];
    for (const item of audit.catalog ?? []) {
      if (summary.offers.length < 8 && !summary.offers.some(offer => offer.name === item.name))
        summary.offers.push({ ...item, action: null });
    }
    summary.notes = [...flags];
    for (const [id, detail] of entries) {
      let finding = grouped.get(id);
      if (!finding) {
        finding = { id, ...rules[id], urls: [], evidence: [] };
        grouped.set(id, finding);
      }
      finding.urls.push(page.url);
      if (finding.evidence.length < 3) finding.evidence.push(`Page ${pages.length} · ${detail}`);
    }
  }
  const findings = [...grouped.values()].sort((a, b) =>
    rank[a.severity] - rank[b.severity] || b.urls.length - a.urls.length || a.id.localeCompare(b.id, "en"));
  return { pages, findings, summaries, evidenceHash: digest({ sources, pages, findings }) };
}
