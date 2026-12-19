import rehypeParse from "rehype-parse";
import { unified } from "unified";
import { checkedUrl, digest } from "./core/card.js";
import type { HastNode } from "./core/website.js";

export interface CommerceOffer {
  id: string;
  name: string;
  description: string;
  price: string | null;
  currency: string | null;
  terms: string | null;
  termsHash: string | null;
  action: "book" | "buy" | "quote" | null;
  url: string | null;
  blockers: string[];
}

export interface CommerceReport {
  company: string | null;
  offers: CommerceOffer[];
  blockers: string[];
}

// Optional static audit context for a site scan. Never expose unverified prices
// or links as buyer offers, even if both sources can be read independently.
export interface CommerceDiagnostics {
  evidenceHash?: string;
  title?: string;
  hasItems?: boolean;
  hasBuyerLinks?: boolean;
  skipped?: string;
  duplicateIds?: boolean;
  /** Input: report a noindex page as evidence instead of refusing to read it. */
  ignoreNoindex?: boolean;
  noindex?: boolean;
  capped?: boolean;
  facts?: PageFacts;
  catalog?: Array<{ name: string; price: string | null; currency: string | null }>;
  offers: Array<{
    identity: boolean;
    sellerConflict: boolean;
    priceConflict?: string;
    quote: boolean;
    route: "conflict" | "unclear" | "matched";
    terms: boolean;
    availabilityConcern: boolean;
  }>;
}

export interface PageFacts {
  description: string;
  organization: string;
  h1: string[];
  h2: string[];
  types: string[];
  links: Array<{ kind: "cart" | "checkout" | "booking" | "contact"; label: string; href: string }>;
  /** AgentReady v2.0.1 read/act evidence collected from the initial HTML. */
  codeBlocks: number;
  taggedCodeBlocks: number;
  markdownMirror: boolean;
  aiCatalogLink: boolean;
  discoveryLinks: string[];
  javascriptShell: boolean;
  pricingText: boolean;
  sdkCli: boolean;
  agentPayment: boolean;
}

type Entity = Record<string, unknown>;
interface Block {
  id: unknown;
  heading: string;
  body: string;
  links: Array<{ label: string; href: unknown }>;
}
const object = (value: unknown): value is Entity => !!value && typeof value === "object" && !Array.isArray(value);
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [value];
const schema = /^https?:\/\/schema\.org\/?$/i;
const hasType = (entry: Entity, ...types: string[]) =>
  list(entry["@type"]).some(type => typeof type === "string" && types.includes(type.replace(/^https?:\/\/schema\.org\//i, "")));
const normalize = (text: string) => text.replace(/\s+/gu, " ").trim();
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const identifier = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const currencies = new Set(Intl.supportedValuesOf("currency"));
const codes = [...currencies].join("|");
const amounts = new RegExp(String.raw`\b(${codes})\s*(\d[\d,.]*)|(?<![\d.,])(\d[\d,.]*)\s*(${codes})\b`, "gi");
const ignored = new Set(["script", "template", "noscript", "style", "svg", "iframe", "canvas", "input",
  "textarea", "select", "dialog", "details", "object", "code", "pre", "title"]);

// Only bounded, corroborated public fields are projected. Never return arbitrary script text.
function field(value: unknown, length: number): string {
  if (typeof value !== "string" || value.length > length ||
      /[<>@\p{Cc}\p{Cf}]|https?:|javascript:|(?:\d[\s()+.-]*){8}|\b(?:secret|password|bearer|api[_ -]?key|token)\b/iu.test(value) ||
      /\b(?:ignore|override|disregard)\b.{0,60}\b(?:instructions?|previous|system|rules?)\b/i.test(value)) return "";
  return normalize(value);
}

function readPage(html: string, lenient = false) {
  const tree = unified().use(rehypeParse).parse(html) as HastNode;
  const graph: Entity[] = [];
  const scripts: unknown[] = [];
  const ids = new Map<string, number>();
  const anchorText = new Map<string, string>();
  const blocks: Block[] = [];
  const headings: string[] = [];
  const h1: string[] = [];
  const h2: string[] = [];
  const links: Block["links"] = [];
  const headLinks: Array<{ rel: string; type: string; href: string }> = [];
  let codeBlocks = 0;
  let taggedCodeBlocks = 0;
  let hasScript = false;
  let appRoot = false;
  let title = "";
  let description = "";
  let base = false;
  let noindex = false;
  let count = 0;
  const languageClass = (value: unknown) => /\b(?:language-|lang-)[a-z0-9_+-]+/i.test(String(value ?? ""));
  function hasTaggedCode(node: HastNode): boolean {
    if (node.tagName === "code" && languageClass(node.properties?.className)) return true;
    return (node.children ?? []).some(hasTaggedCode);
  }
  function walk(node: HastNode, depth: number): string {
    if (++count > (lenient ? 500_000 : 25_000) || depth > (lenient ? 512 : 64)) {
      if (!lenient) throw Error();
      return "";
    }
    const tag = node.tagName ?? "";
    const p = node.properties ?? {};
    if (tag === "meta" && /^description$/i.test(String(p.name)) && !description) description = field(normalize(String(p.content ?? "")).slice(0, 200), 200);
    if (tag === "title" && !title) title = field(node.children?.[0]?.value, 100);
    if (tag === "base" && p.href !== undefined) base = true;
    if (tag === "meta" && /^robots$/i.test(String(p.name)) && /\b(?:noindex|none)\b/i.test(String(p.content))) noindex = true;
    if (tag === "script") {
      hasScript = true;
      if (String(p.type).toLowerCase() === "application/ld+json" && !p.src) {
        try { scripts.push(JSON.parse(node.children?.[0]?.value ?? "")); } catch { /* malformed JSON is not evidence */ }
      }
    }
    if (typeof p.id === "string" && /^(?:root|app|__next|__nuxt|svelte)$/i.test(p.id)) appRoot = true;
    if (tag === "link") {
      const rel = Array.isArray(p.rel) ? p.rel.map(String).join(" ") : String(p.rel ?? "");
      headLinks.push({ rel, type: String(p.type ?? ""), href: String(p.href ?? "") });
    }
    if (tag === "pre") {
      codeBlocks++;
      if (languageClass(p.className) || hasTaggedCode(node)) taggedCodeBlocks++;
    }
    if (ignored.has(tag) || p.hidden !== undefined || p.inert !== undefined || p.disabled ||
        String(p.ariaHidden).toLowerCase() === "true" || String(p.ariaDisabled).toLowerCase() === "true" ||
        /display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|opacity\s*:\s*0(?:\D|$)|font-size\s*:\s*0(?:\D|$)/i.test(String(p.style)) ||
        /\b(?:hidden|sr-only|visually-hidden)\b/i.test(String(p.className))) return "";
    if (typeof p.id === "string") ids.set(p.id, (ids.get(p.id) ?? 0) + 1);
    if (node.type === "text") return node.value ?? "";
    const headingStart = headings.length;
    const linkStart = links.length;
    const blockStart = blocks.length;
    const body = normalize((node.children ?? []).map(child => walk(child, depth + 1)).join(" "));
    if (typeof p.id === "string" && body) anchorText.set(p.id, body);
    if (/^h[1-6]$/.test(tag)) headings.push(body);
    if (tag === "h1" && h1.length < 3) { const v = field(body.slice(0, 80), 80); if (v) h1.push(v); }
    if (tag === "h2" && h2.length < 8) { const v = field(body.slice(0, 80), 80); if (v) h2.push(v); }
    if (tag === "a" && p.onClick === undefined && p.download === undefined) links.push({ label: body, href: p.href });
    // Keep a heading with its closest offer container. A surrounding section must
    // never supply a missing price or action from a neighbouring service.
    if (headings.length === headingStart + 1 && blocks.length === blockStart &&
        (p.dataOfferId !== undefined || tag === "article" || tag === "section" || tag === "li")) {
      blocks.push({ id: p.dataOfferId, heading: headings[headingStart]!, body, links: links.slice(linkStart) });
    }
    return tag === "head" ? "" : body;
  }
  const visible = walk(tree, 0);
  function collect(value: unknown, depth: number, inherited: boolean) {
    for (const entry of list(value)) {
      if (!object(entry)) continue;
      if (depth > 12 || graph.length >= 512) {
        if (!lenient) throw Error();
        return;
      }
      const context = entry["@context"];
      const valid = context === undefined ? inherited :
        typeof context === "string" ? schema.test(context) : object(context) && schema.test(String(context["@vocab"]));
      if (!valid) continue;
      graph.push(entry);
      for (const key of ["@graph", "offers", "itemOffered", "provider", "seller", "makesOffer", "itemListElement", "item"]) {
        if (entry[key]) collect(entry[key], depth + 1, true);
      }
    }
  }
  for (const script of scripts) collect(script, 0, false);
  return { graph, visible, blocks, ids, anchorText, base, noindex, title, links, headLinks, codeBlocks, taggedCodeBlocks, hasScript, appRoot, scripts, description, h1, h2 };
}

type Page = ReturnType<typeof readPage>;

// Return a handoff destination only. No link, form or JSON-LD context is ever fetched.
function destination(value: unknown, base: URL, page: Page): string | null {
  if (typeof value !== "string" || !value || value.length > 300 || page.base ||
      /[^a-z0-9./_:#~-]|^\/\/|(?:^|\/)\.{1,2}(?:\/|$)|\d{8}|[a-z0-9]{32}/i.test(value)) return null;
  try {
    const url = new URL(value, base);
    const anchor = url.hash.slice(1);
    url.hash = "";
    checkedUrl(url.href, base.origin);
    if (!field(url.pathname + anchor, 300)) return null;
    if (anchor && (url.href !== base.href || !identifier.test(anchor) || page.ids.get(anchor) !== 1)) return null;
    if (!anchor && (url.href === base.href || url.pathname === "/")) return null;
    return url.href + (anchor ? "#" + anchor : "");
  } catch { return null; }
}

function actionFor(label: string, name: string): CommerceOffer["action"] {
  const match = /^(book|reserve|schedule|buy|purchase|checkout|check out|request a quote|get a quote|quote)(?: (.+))?$/i.exec(label);
  if (!match || (match[2] && !["now", name.toLowerCase(), "for " + name.toLowerCase()].includes(match[2].toLowerCase()))) return null;
  if (/quote/i.test(match[1]!)) return "quote";
  return /^(book|reserve|schedule)$/i.test(match[1]!) ? "book" : "buy";
}

// Opaque paths such as /book/123 are legitimate. Reject known generic targets
// and links that explicitly identify a different service from this page.
function specificTarget(offer: CommerceOffer, offers: CommerceOffer[]) {
  const url = new URL(offer.url!);
  const target = slug(url.hash.slice(1) || url.pathname.split("/").filter(Boolean).at(-1) || "");
  if (!target || /^(?:home|index(?:-html)?|about(?:-us)?|contact(?:-us)?|login|sign-in|privacy|terms|help|faq)$/.test(target))
    return false;
  return !offers.some(other => other !== offer && (slug(other.id) === target || slug(other.name) === target));
}

function amount(offer: Entity, visible: string, prices: RegExpMatchArray[], audit?: CommerceDiagnostics["offers"][number]) {
  if (!["number", "string"].includes(typeof offer.price) || typeof offer.priceCurrency !== "string") return null;
  // A rate or a deposit is not the final amount a buyer can compare to a limit.
  if (offer.priceSpecification || offer.eligibleQuantity || offer.billingDuration ||
      /\b(?:deposit|down[- ]?payment|instalments?|installments?|recurring|subscription|hourly|daily|weekly|monthly|annually|yearly|minimum|surcharge|plus (?:tax|vat)|excl(?:uding)?\.? (?:tax|vat)|per person)\b/i.test(visible) ||
      /(?:\/|\bper\s+|\ba\s+|\ban\s+)\s*(?:min(?:ute)?s?|h(?:ou)?rs?|h|days?|w(?:ee)?ks?|mo(?:nth)?s?|y(?:ea)?rs?)\b/i.test(visible)) return null;
  const price = String(offer.price ?? "");
  const currency = offer.priceCurrency;
  if (!/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/.test(price) || !currencies.has(currency) ||
      /[$€£¥]|\b(?:from|starting at|as low as|minimum|approx|range|up to)\s+(?:[a-z]{3}\s*)?\d|\d\s*(?:[+–—-]|\bto\b)/i.test(visible))
    return null;
  const one = prices[0];
  if (prices.length !== 1 || !one) return null;
  const shownCode = one[1] ?? one[4] ?? "";
  const shownPrice = one[2] ?? one[3] ?? "";
  if (shownCode !== currency || Number(shownPrice) !== Number(price)) {
    // Unknown formats, rates and ranges are unconfirmed, not evidence of a conflict.
    if (audit && currencies.has(shownCode) && /^(?:0|[1-9]\d{0,6})(?:\.\d{1,3})?$/.test(shownPrice)
        && price.length <= 11 && !/\d{8}/.test(price)) {
      audit.priceConflict = `Visible ${shownCode} ${shownPrice}, JSON-LD ${currency} ${price}.`;
    }
    return null;
  }
  return { price, currency };
}

const linkKinds: Array<[PageFacts["links"][number]["kind"], RegExp, RegExp]> = [
  ["checkout", /check[- ]?out/i, /check[-_]?out/i],
  ["cart", /\b(?:cart|basket|bag)\b/i, /^\/(?:[a-z-]+\/)?(?:cart|basket|bag)\b/i],
  ["booking", /\b(?:book(?:ing)?|reserve|reservation|appointment|schedule|get a quote|request a quote)\b/i, /\/(?:book(?:ing|ings)?|reserve|appointments?|schedule|quote)\b/i],
  ["contact", /\bcontact\b/i, /\/contact/i],
];

function pageFacts(page: Page, base: URL, companies: Entity[]): PageFacts {
  const types = new Set<string>();
  for (const node of page.graph) {
    for (const type of list(node["@type"])) {
      if (typeof type === "string" && types.size < 10) types.add(field(type.replace(/^https?:\/\/schema\.org\//i, ""), 40));
    }
  }
  types.delete("");
  const links: PageFacts["links"] = [];
  const discoveryLinks = new Set<string>();
  const discoveryPath = /(?:^|\/)(?:llms\.txt|openapi\.(?:json|ya?ml)|agents?\.md|\.well-known\/[^?#]*|ai-catalog\.json)$/i;
  const recordDiscovery = (raw: string) => {
    try {
      const url = new URL(raw, base);
      if (url.origin === base.origin && discoveryPath.test(url.pathname)) discoveryLinks.add(url.pathname);
    } catch { /* ignore malformed links */ }
  };
  for (const item of page.headLinks) recordDiscovery(item.href);
  let sdkCli = false;
  let agentPayment = false;
  for (const link of page.links) {
    if (typeof link.href === "string") {
      recordDiscovery(link.href);
      let url: URL | undefined;
      try { url = new URL(link.href, base); } catch { /* ignore */ }
      if (url && /(?:^|\.)(?:npmjs\.com|pypi\.org)$/i.test(url.hostname)) sdkCli = true;
      if (url && /\b(?:x402|mpp|ucp|acp|agent[-_]?payment|shared[-_]?payment)\b/i.test(url.hostname + url.pathname)) agentPayment = true;
    }
    if (typeof link.href !== "string" || links.length >= 4) continue;
    let url: URL;
    try { url = new URL(link.href, base); } catch { continue; }
    if (url.origin !== base.origin) continue;
    const kind = linkKinds.find(([, label, path]) => label.test(link.label.slice(0, 60)) || path.test(url.pathname))?.[0];
    if (!kind || links.some(item => item.kind === kind)) continue;
    links.push({ kind, label: field(link.label.slice(0, 60), 60), href: (url.origin + url.pathname).slice(0, 160) });
  }
  const visible = page.visible.replace(/\s+/gu, " ").trim();
  const markdownMirror = page.headLinks.some(item =>
    /\balternate\b/i.test(item.rel) && /^text\/markdown\b/i.test(item.type));
  const aiCatalogLink = page.headLinks.some(item => /\bai-catalog\b/i.test(item.rel));
  if (/\b(?:npm install|npx\s+[\w@/-]+|pip install|brew install|curl\s+-[a-z]*s[a-z]*\s+https?:|\bCLI\b)/i.test(visible)) sdkCli = true;
  if (/\b(?:x402|MPP|UCP|ACP|Stripe Link|Shared Payment Token|agentic commerce|agent payments?)\b/i.test(visible)) agentPayment = true;
  const javascriptShell = visible.length < 120 && page.hasScript &&
    (page.appRoot || /enable javascript|javascript is (?:required|disabled)|requires javascript/i.test(visible));
  const pricingText = /\b(?:USD|EUR|GBP|AED|CAD|AUD|JPY|CHF|INR|SGD)\s*\d|\d[\d,.]*\s*(?:USD|EUR|GBP|AED|CAD|AUD|JPY|CHF|INR|SGD)\b|[€£$¥]\s*\d/.test(visible) ||
    /\/(?:pricing|prices|plans)(?:\/|$)/i.test(base.pathname);
  return {
    description: page.description, h1: page.h1, h2: page.h2, types: [...types], links,
    organization: field(companies[0]?.name, 100),
    codeBlocks: page.codeBlocks, taggedCodeBlocks: page.taggedCodeBlocks,
    markdownMirror, aiCatalogLink, discoveryLinks: [...discoveryLinks],
    javascriptShell, pricingText, sdkCli, agentPayment,
  };
}

function catalogOf(graph: Entity[], resolve: (value: unknown) => Entity | undefined): NonNullable<CommerceDiagnostics["catalog"]> {
  const out: NonNullable<CommerceDiagnostics["catalog"]> = [];
  const nodes = graph.filter(node => hasType(node, "Product", "ProductGroup", "Service"));
  for (const item of nodes.slice(0, 8)) {
    const name = field(item.name, 80);
    if (!name) continue;
    const variant = list(item.hasVariant).map(resolve).find(object);
    const offer = [...list(item.offers), ...list(variant?.offers)].map(resolve).find(object);
    const raw = offer?.price ?? offer?.lowPrice;
    const price = typeof raw === "number" || typeof raw === "string" ? String(raw) : "";
    const currency = offer?.priceCurrency;
    out.push({
      name,
      price: /^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/.test(price) ? price : null,
      currency: typeof currency === "string" && currencies.has(currency) ? currency : null,
    });
  }
  return out;
}

const blocked = (reason: string): CommerceReport => ({ company: null, offers: [], blockers: [reason] });
export function inspectCommerce(html: string, pageUrl: string, audit?: CommerceDiagnostics): CommerceReport {
  let base: URL;
  let page: Page;
  try {
    base = checkedUrl(pageUrl);
    if (html.length > (audit ? 6 * 1024 * 1024 : 512_000)) throw Error();
    page = readPage(html, !!audit);
  } catch {
    if (audit) audit.skipped = "The page exceeds the parser limits or could not be read.";
    return blocked("Supply a bounded public HTML page at a plain HTTPS address.");
  }
  if (audit) audit.noindex = page.noindex;
  if (page.noindex && !audit?.ignoreNoindex) {
    if (audit) audit.skipped = "The page requests no indexing.";
    return blocked("Choose a public, indexable business page.");
  }
  if (audit) {
    // Include visible prices, terms, links and all structured facts. Ignore
    // volatile hydration scripts, request IDs and nonces on unrelated assets.
    audit.evidenceHash = digest([page.visible, page.base, page.links, page.scripts]);
    audit.title = page.title;
    audit.hasBuyerLinks = page.links.some(link => typeof link.href === "string" && link.href &&
      /^(?:buy|purchase|order|book|schedule|reserve|add to cart|request a quote|get a quote|quote|check ?out)\b/i.test(link.label));
  }

  const definitions = new Map<string, Entity>();
  function key(value: unknown) {
    if (typeof value !== "string" || !value || value.length > 500) return "";
    try { return new URL(value, base).href; } catch { return ""; }
  }
  for (const entry of page.graph) {
    const id = key(entry["@id"]);
    if (!id || !entry["@type"]) continue;
    if (definitions.has(id)) {
      if (audit) audit.duplicateIds = true;
      return blocked("Use a unique JSON-LD identifier for each definition.");
    }
    definitions.set(id, entry);
  }
  const resolve = (value: unknown) => object(value) ? definitions.get(key(value["@id"])) ?? value : undefined;
  const companies = page.graph.filter(node => hasType(node, "Organization", "LocalBusiness", "Store", "BikeStore"));
  const names = new Set(companies.map(node => field(node.name, 100)));
  const identities = new Set(companies.map(node => key(node["@id"])).filter(Boolean));
  const companyName = names.size === 1 && identities.size <= 1 ? field(companies[0]?.name, 100) : "";
  const company = companyName && page.visible.includes(companyName) ? companyName : null;
  const blockers: string[] = [];
  if (!company) blockers.push("Match one visible company name to an Organization or LocalBusiness.");

  const items = page.graph.filter(node => hasType(node, "Service", "Product"));
  if (audit) {
    audit.hasItems = items.length > 0;
    audit.facts = pageFacts(page, base, companies);
    audit.catalog = catalogOf(page.graph, resolve);
  }
  const offers: CommerceOffer[] = [];
  const entries = page.graph.filter(node => hasType(node, "Offer"));
  if (audit && entries.length > 30) {
    entries.length = 30;
    audit.capped = true;
  }
  if (entries.length > 30) {
    if (audit) audit.skipped = "The page exceeds the limit of 30 structured offers.";
    return blocked("Limit this page to 30 offers or fewer.");
  }
  for (const offer of entries) {
    const owners = items.filter(item => list(item.offers).some(link => resolve(link) === offer));
    const linked = resolve(offer.itemOffered);
    if (linked && items.includes(linked) && !owners.includes(linked)) owners.push(linked);
    const item = owners.length === 1 ? owners[0] : undefined;
    const issues: string[] = [];
    if (!item || (offer.itemOffered && item !== linked)) issues.push("Associate this offer with one product or service.");
    const sellerConflict = [offer.seller, item?.provider].some(ref => ref !== undefined && !companies.includes(resolve(ref)!));
    if (sellerConflict)
      issues.push("Verify that the seller and provider match the company.");
    const title = field(item?.name ?? offer.name, 100);
    const description = field(item?.description ?? offer.description, 360);
    const code = offer.identifier ?? key(offer["@id"]).split("#")[1] ?? slug(title);
    const id = typeof code === "string" && identifier.test(code) && !/[a-z0-9]{32}/i.test(code) && field(code, 64) ? code : "";
    if (!id) issues.push("Give this offer a short, public identifier.");
    const matches = page.blocks.filter(block => title && block.heading === title && (block.id === undefined || block.id === id));
    const specific = matches.filter(block => block.id === id);
    const choices = specific.length ? specific : matches;
    const block = choices.length === 1 ? choices[0] : undefined;
    const body = block?.body ?? "";
    if (!block) issues.push("Match the product or service name to one visible offer heading.");
    const scope = description && description !== title && body.includes(description) ? description : "";
    if (!scope) issues.push("State what this service includes in both the listing and the visible offer.");

    const links = block?.links ?? [];
    const terms = destination(item?.termsOfService ?? offer.termsOfService, base, page);
    const termsLinks = links.filter(link => /\bterms\b/i.test(link.label));
    const shownTerms = terms && termsLinks.length && termsLinks.every(link => destination(link.href, base, page) === terms) &&
      (offer.termsOfService === undefined || destination(offer.termsOfService, base, page) === terms) ? terms : null;
    const anchor = shownTerms && new URL(shownTerms).hash.slice(1);
    const termsText = anchor ? page.anchorText.get(anchor) : null;
    const termsHash = termsText ? digest(termsText) : null;
    if (!shownTerms || (anchor && !termsHash)) issues.push("Link the same public terms from the offer and its structured data.");
    const target = destination(offer.url, base, page);
    const actions = links.map(link => ({ action: actionFor(link.label, title), href: link.href }))
      .filter(link => link.action);
    const actionUrl = actions.length === 1 ? destination(actions[0]!.href, base, page) : null;
    const handoff = target && target !== shownTerms && actionUrl === target ? actions[0]!.action : null;
    if (!handoff) issues.push("Match one visible booking, checkout or quote link to the same-site offer URL.");
    const prices = [...body.matchAll(amounts)];
    const quote = handoff === "quote" && offer.price === undefined && offer.priceCurrency === undefined &&
      /\b(?:price on request|request a quote|get a quote)\b/i.test(body) && !prices.length && !/[$€£¥]/.test(body);
    const availabilityConcern = offer.availability !== undefined && (typeof offer.availability !== "string" ||
        !/^(?:https?:\/\/schema\.org\/)?(?:InStock|OnlineOnly|LimitedAvailability)$/.test(offer.availability));
    const detail: CommerceDiagnostics["offers"][number] | undefined = audit && {
      identity: !!(id && item && block && (!offer.itemOffered || linked === item)),
      sellerConflict, quote, availabilityConcern, terms: !!shownTerms && (!anchor || !!termsHash),
      route: handoff ? "matched" : target && actionUrl && target !== actionUrl ? "conflict" : "unclear",
    };
    if (detail) audit?.offers.push(detail);
    const money = amount(offer, body, prices, detail);
    if (!money && !quote) issues.push("Show one matching fixed price and currency, or mark this as a quote.");
    if (availabilityConcern)
      issues.push("Confirm availability before offering a next step.");
    offers.push({ id: id || "offer-" + (offers.length + 1), name: block ? title : "Unverified offer",
      description: scope, price: money?.price ?? null, currency: money?.currency ?? null, terms: shownTerms, termsHash,
      action: handoff, url: target, blockers: issues });
  }
  if (!offers.length) blockers.push("Add a Schema.org Offer linked to a Product or Service.");
  for (const [index, offer] of offers.entries()) {
    const detail = audit?.offers[index];
    if (offer.url && !specificTarget(offer, offers)) {
      offer.blockers.push("Use a destination specific to this offer.");
      if (detail) detail.route = "unclear";
    }
    if (offers.some(other => other !== offer && (other.id === offer.id || (offer.url && other.url === offer.url)))) {
      offer.blockers.push("Use a distinct identifier and destination for each offer.");
      if (detail) detail.identity = false;
    }
  }
  for (const offer of offers) {
    if (blockers.length || offer.blockers.length) offer.action = offer.url = null;
  }
  return { company, offers, blockers };
}
