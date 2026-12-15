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

function readPage(html: string) {
  const tree = unified().use(rehypeParse).parse(html) as HastNode;
  const graph: Entity[] = [];
  const scripts: unknown[] = [];
  const ids = new Map<string, number>();
  const anchorText = new Map<string, string>();
  const blocks: Block[] = [];
  const headings: string[] = [];
  const links: Block["links"] = [];
  let base = false;
  let noindex = false;
  let count = 0;
  function walk(node: HastNode, depth: number): string {
    if (++count > 25_000 || depth > 64) throw Error();
    const tag = node.tagName ?? "";
    const p = node.properties ?? {};
    if (tag === "base" && p.href !== undefined) base = true;
    if (tag === "meta" && /^robots$/i.test(String(p.name)) && /\b(?:noindex|none)\b/i.test(String(p.content))) noindex = true;
    if (tag === "script" && String(p.type).toLowerCase() === "application/ld+json" && !p.src) {
      try { scripts.push(JSON.parse(node.children?.[0]?.value ?? "")); } catch { /* malformed JSON is not evidence */ }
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
      if (depth > 12 || graph.length >= 512) throw Error();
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
  return { graph, visible, blocks, ids, anchorText, base, noindex };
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

function amount(offer: Entity, visible: string, prices: RegExpMatchArray[]) {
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
  if (prices.length !== 1 || !one || (one[1] ?? one[4]) !== currency || Number(one[2] ?? one[3]) !== Number(price)) return null;
  return { price, currency };
}

const blocked = (reason: string): CommerceReport => ({ company: null, offers: [], blockers: [reason] });
export function inspectCommerce(html: string, pageUrl: string): CommerceReport {
  let base: URL;
  let page: Page;
  try {
    base = checkedUrl(pageUrl);
    if (html.length > 512_000) throw Error();
    page = readPage(html);
  } catch { return blocked("Supply a bounded public HTML page at a plain HTTPS address."); }
  if (page.noindex) return blocked("Choose a public, indexable business page.");

  const definitions = new Map<string, Entity>();
  function key(value: unknown) {
    if (typeof value !== "string" || !value || value.length > 500) return "";
    try { return new URL(value, base).href; } catch { return ""; }
  }
  for (const entry of page.graph) {
    const id = key(entry["@id"]);
    if (!id || !entry["@type"]) continue;
    if (definitions.has(id)) return blocked("Use a unique JSON-LD identifier for each definition.");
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
  const offers: CommerceOffer[] = [];
  const entries = page.graph.filter(node => hasType(node, "Offer"));
  if (entries.length > 30) return blocked("Limit this page to 30 offers or fewer.");
  for (const offer of entries) {
    const owners = items.filter(item => list(item.offers).some(link => resolve(link) === offer));
    const linked = resolve(offer.itemOffered);
    if (linked && items.includes(linked) && !owners.includes(linked)) owners.push(linked);
    const item = owners.length === 1 ? owners[0] : undefined;
    const issues: string[] = [];
    if (!item || (offer.itemOffered && item !== linked)) issues.push("Associate this offer with one product or service.");
    if ([offer.seller, item?.provider].some(ref => ref !== undefined && !companies.includes(resolve(ref)!)))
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
    const handoff = actions.length === 1 && target && target !== shownTerms &&
      destination(actions[0]!.href, base, page) === target ? actions[0]!.action : null;
    if (!handoff) issues.push("Match one visible booking, checkout or quote link to the same-site offer URL.");
    const prices = [...body.matchAll(amounts)];
    const money = amount(offer, body, prices);
    const quote = handoff === "quote" && offer.price === undefined && offer.priceCurrency === undefined &&
      /\b(?:price on request|request a quote|get a quote)\b/i.test(body) && !prices.length && !/[$€£¥]/.test(body);
    if (!money && !quote) issues.push("Show one matching fixed price and currency, or mark this as a quote.");
    if (offer.availability !== undefined && (typeof offer.availability !== "string" ||
        !/^(?:https?:\/\/schema\.org\/)?(?:InStock|OnlineOnly|LimitedAvailability)$/.test(offer.availability)))
      issues.push("Confirm availability before offering a next step.");
    offers.push({ id: id || "offer-" + (offers.length + 1), name: block ? title : "Unverified offer",
      description: scope, price: money?.price ?? null, currency: money?.currency ?? null, terms: shownTerms, termsHash,
      action: handoff, url: target, blockers: issues });
  }
  if (!offers.length) blockers.push("Add a Schema.org Offer linked to a Product or Service.");
  for (const offer of offers) {
    if (offer.url && !specificTarget(offer, offers)) offer.blockers.push("Use a destination specific to this offer.");
    if (offers.some(other => other !== offer && (other.id === offer.id || (offer.url && other.url === offer.url))))
      offer.blockers.push("Use a distinct identifier and destination for each offer.");
  }
  for (const offer of offers) {
    if (blockers.length || offer.blockers.length) offer.action = offer.url = null;
  }
  return { company, offers, blockers };
}
