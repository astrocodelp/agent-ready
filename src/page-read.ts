import rehypeParse from "rehype-parse";
import { unified } from "unified";
import { checkedUrl } from "./core/card.js";
import { sameWebsite } from "./core/common.js";
import { type HastNode, pageFacts, websiteUrl } from "./core/website.js";
import type { Fetcher } from "./fetcher.js";

/**
 * Reads one public page and lists the offers (products or services) an AI
 * shopping assistant could extract from it. Structured data comes first;
 * visible headings and prices are a fallback.
 */

export type OfferSource = "json-ld" | "microdata" | "page-text";

export interface PageOffer {
  name: string;
  description: string;
  price: string | null;
  currency: string | null;
  url: string | null;
  source: OfferSource;
}

export interface PageRead {
  url: string;
  origin: string;
  title: string;
  offers: PageOffer[];
  signals: { jsonLd: boolean; llmsTxt?: boolean; sitemap?: boolean };
}

export const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const MAX_OFFERS = 30;

const GENERIC_ERROR = "We couldn't reach that site. Check the address and try again.";

const SYMBOLS: Record<string, string> = { "$": "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR" };
const CODES = "AED|USD|EUR|GBP|CAD|AUD|NZD|CHF|SAR|QAR|KWD|BHD|OMR|INR|SEK|NOK|DKK|PLN|JPY|MXN|BRL|ZAR|SGD|HKD";
const CURRENCY = `(?:${CODES}|Dhs?\\.?|[$€£¥₹])`;
const NUMBER = "\\d{1,3}(?:[.,\\s]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?";
const priceBefore = new RegExp(`(?<![\\w])(${CURRENCY})\\s?(${NUMBER})(?![\\d])`, "giu");
const priceAfter = new RegExp(`(?<![\\d.,])(${NUMBER})\\s?(${CURRENCY})(?![\\w])`, "giu");

type Entity = Record<string, unknown>;
const isObject = (value: unknown): value is Entity => !!value && typeof value === "object" && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined ? [] : [value]);
const clean = (value: unknown, limit: number): string => {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value)
    .replace(/<\/?(?:p|br|div|li|ul|h\d)\b[^>]*>/giu, " ")
    .replace(/<[^>]*>/gu, "")
    .replace(/&nbsp;/gu, " ")
    .replace(/&amp;/gu, "&")
    .replace(/&#0?39;|&apos;/gu, "'")
    .replace(/&quot;/gu, '"')
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, limit);
};
const typesOf = (entry: Entity): string[] =>
  list(entry["@type"]).filter((t): t is string => typeof t === "string").map((t) => t.replace(/^https?:\/\/schema\.org\//iu, ""));

function currencyCode(raw: string): string | null {
  const token = raw.replace(/\.$/u, "");
  if (SYMBOLS[token]) return SYMBOLS[token];
  if (/^dhs?$/iu.test(token)) return "AED";
  return /^[A-Z]{3}$/iu.test(token) ? token.toUpperCase() : null;
}

/** "12,00" -> "12", "1.299,50" -> "1299.50", "1,299" -> "1299". */
/**
 * Text scraped from a product card often starts with a review rating and
 * variant labels ("3.9 regular Black"). That is noise, not a description.
 */
export function usableDescription(text: string): string {
  const value = text.trim();
  if (value.length < 12 || /^[0-5](?:\.\d)?(?:\s|$)/u.test(value)) return "";
  return value;
}

export function normalizeAmount(raw: string): string | null {
  let text = raw.trim().replace(/\s/gu, "");
  if (!/^\d[\d.,]*$/u.test(text)) return null;
  const comma = text.lastIndexOf(",");
  const dot = text.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? "," : ".";
    const thousands = decimal === "," ? /\./gu : /,/gu;
    text = text.replace(thousands, "").replace(decimal, ".");
  } else if (comma >= 0) {
    text = /,\d{1,2}$/u.test(text) && text.indexOf(",") === comma ? text.replace(",", ".") : text.replace(/,/gu, "");
  } else if (dot >= 0 && /^\d{1,3}(?:\.\d{3})+$/u.test(text)) {
    text = text.replace(/\./gu, "");
  }
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0 || value > 1e9) return null;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function priceIn(text: string): { price: string; currency: string | null; at: number } | null {
  let best: { price: string; currency: string | null; at: number } | null = null;
  for (const [pattern, order] of [[priceBefore, "before"], [priceAfter, "after"]] as const) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const price = normalizeAmount(order === "before" ? match[2]! : match[1]!);
      if (!price || Number(price) === 0) continue;
      const at = match.index ?? 0;
      if (!best || at < best.at) best = { price, currency: currencyCode(order === "before" ? match[1]! : match[2]!), at };
      break;
    }
  }
  return best;
}

function countPrices(text: string): number {
  const seen = new Set<number>();
  for (const pattern of [priceBefore, priceAfter]) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) seen.add(match.index ?? 0);
  }
  return seen.size;
}

function link(value: unknown, base: URL): string | null {
  const raw = isObject(value) ? value["@id"] : value;
  if (typeof raw !== "string" || !raw || raw.length > 2000) return null;
  try {
    const url = new URL(raw, base);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

function amountOf(value: unknown): string | null {
  if (typeof value === "number") return normalizeAmount(String(value));
  return typeof value === "string" ? normalizeAmount(value) : null;
}

/** First priced Offer under a Product's `offers`, including AggregateOffer. */
function offerPrice(offers: unknown, depth = 0): { price: string | null; currency: string | null; url: unknown } {
  const none = { price: null, currency: null, url: undefined };
  if (depth > 3) return none;
  for (const offer of list(offers)) {
    if (!isObject(offer)) continue;
    const price = amountOf(offer.price) ?? amountOf(offer.lowPrice) ?? amountOf(offer.highPrice);
    const currency = typeof offer.priceCurrency === "string" && /^[A-Za-z]{3}$/u.test(offer.priceCurrency)
      ? offer.priceCurrency.toUpperCase() : null;
    const spec = isObject(offer.priceSpecification) ? offer.priceSpecification : null;
    const specPrice = spec ? amountOf(spec.price) : null;
    if (price ?? specPrice) return { price: price ?? specPrice, currency: currency ?? (typeof spec?.priceCurrency === "string" ? spec.priceCurrency.toUpperCase() : null), url: offer.url };
    const nested = offerPrice(offer.offers, depth + 1);
    if (nested.price) return nested;
    if (offer.url) return { price: null, currency, url: offer.url };
  }
  return none;
}

function jsonLdOffers(tree: HastNode, base: URL): PageOffer[] {
  const found: PageOffer[] = [];
  const scripts: string[] = [];
  (function collect(node: HastNode, depth: number) {
    if (depth > 200) return;
    if (node.tagName === "script" && String(node.properties?.type ?? "").toLowerCase().split(";")[0]?.trim() === "application/ld+json")
      scripts.push((node.children ?? []).map((child) => child.value ?? "").join(""));
    for (const child of node.children ?? []) collect(child, depth + 1);
  })(tree, 0);

  function visit(value: unknown, depth: number) {
    if (depth > 12 || found.length >= 200) return;
    if (Array.isArray(value)) { for (const item of value) visit(item, depth + 1); return; }
    if (!isObject(value)) return;
    const types = typesOf(value);
    if (types.some((t) => t === "Product" || t === "Service" || t === "ProductGroup")) {
      const name = clean(value.name, 140);
      if (name) {
        let money = offerPrice(value.offers);
        if (!money.price && types.includes("ProductGroup")) {
          for (const variant of list(value.hasVariant)) {
            if (isObject(variant)) { money = offerPrice(variant.offers); if (money.price) break; }
          }
        }
        found.push({
          name,
          description: clean(value.description, 240),
          price: money.price,
          currency: money.currency,
          url: link(value.url, base) ?? link(money.url, base),
          source: "json-ld",
        });
      }
      if (types.includes("ProductGroup")) return;
    } else if (types.includes("Offer") && isObject(value.itemOffered) && clean(value.itemOffered.name, 140)) {
      const item = value.itemOffered;
      const money = offerPrice(value);
      found.push({
        name: clean(item.name, 140), description: clean(item.description, 240),
        price: money.price, currency: money.currency,
        url: link(value.url, base) ?? link(item.url, base), source: "json-ld",
      });
      return;
    }
    for (const child of Object.values(value)) if (child && typeof child === "object") visit(child, depth + 1);
  }
  for (const raw of scripts) {
    try { visit(JSON.parse(raw.replace(/^\s*<!--|-->\s*$/gu, "")), 0); } catch { /* ignore invalid JSON-LD */ }
  }
  return found;
}

const textOf = (node: HastNode): string =>
  node.type === "text" ? node.value ?? "" : (node.children ?? []).map(textOf).join("");
const prop = (node: HastNode, name: string): string => {
  const value = node.properties?.[name];
  return Array.isArray(value) ? value.join(" ") : typeof value === "string" ? value : "";
};

function microdataOffers(tree: HastNode, base: URL): PageOffer[] {
  const found: PageOffer[] = [];
  const isScope = (node: HastNode) => node.type === "element" && node.properties?.itemScope !== undefined && node.properties?.itemScope !== false;
  const itemType = (node: HastNode) => prop(node, "itemType").toLowerCase();
  const valueOf = (node: HastNode): string => {
    const content = prop(node, "content");
    if (content) return content;
    if (node.tagName === "meta") return "";
    if (node.tagName === "a" || node.tagName === "link") return prop(node, "href");
    if (node.tagName === "img") return prop(node, "src");
    if (node.tagName === "time") return prop(node, "dateTime") || textOf(node);
    return textOf(node);
  };
  function read(scope: HastNode): Record<string, string> {
    const values: Record<string, string> = {};
    (function walk(node: HastNode, depth: number) {
      if (depth > 60) return;
      for (const child of node.children ?? []) {
        if (child.type !== "element") continue;
        const name = prop(child, "itemProp").split(/\s+/u)[0];
        const nested = isScope(child);
        if (name && !nested && !(name in values)) values[name] = valueOf(child);
        if (nested && /offer/iu.test(itemType(child))) {
          Object.entries(read(child)).forEach(([key, value]) => {
            if (!(`offer.${key}` in values)) values[`offer.${key}`] = value;
          });
          continue;
        }
        if (nested && /product|service/iu.test(itemType(child))) continue;
        walk(child, depth + 1);
      }
    })(scope, 0);
    return values;
  }
  (function find(node: HastNode, depth: number) {
    if (depth > 200) return;
    if (isScope(node) && /schema\.org\/(?:product|service)\b/iu.test(itemType(node))) {
      const v = read(node);
      const name = clean(v.name, 140);
      if (name) {
        const price = normalizeAmount(v["offer.price"] ?? v["offer.lowprice"] ?? "") ??
          normalizeAmount(v["offer.lowPrice"] ?? "");
        const currency = (v["offer.priceCurrency"] ?? "").trim().toUpperCase();
        found.push({
          name, description: clean(v.description, 240), price,
          currency: /^[A-Z]{3}$/u.test(currency) ? currency : null,
          url: link(v["offer.url"] ?? v.url, base), source: "microdata",
        });
      }
    }
    for (const child of node.children ?? []) find(child, depth + 1);
  })(tree, 0);
  return found;
}

const SKIP_TAGS = new Set(["script", "style", "noscript", "template", "svg", "nav", "footer", "select", "option", "form", "iframe"]);
const CHROME = /(?:^|[^a-z])(?:menu|megamenu|navigation|drawer|minicart|cart|modal|popup|cookie|breadcrumbs?|dialog|announcement|newsletter)(?:[^a-z]|$)/iu;
const NOISE = /\b(?:quick add|add to (?:cart|bag|basket)|regular price|sale price|unit price|sold out|choose options|select options|shop now|view (?:details|product))\b:?|(?:^|\s)\+\d+(?=\s|$)/giu;
const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5"]);

/** Fallback: for each visible price, find the smallest surrounding block that has a name. */
function pageTextOffers(tree: HastNode, base: URL): PageOffer[] {
  const chrome = (node: HastNode) =>
    !["html", "body", "main"].includes(node.tagName ?? "") &&
    (CHROME.test(`${prop(node, "className")} ${prop(node, "id")}`) || /^(?:navigation|dialog|alertdialog|menu)$/u.test(prop(node, "role")));
  const memo = new Map<HastNode, string>();
  const visible = (node: HastNode): string => {
    const cached = memo.get(node);
    if (cached !== undefined) return cached;
    let value: string;
    if (node.type === "text") value = node.value ?? "";
    else if (node.type === "element" && (SKIP_TAGS.has(node.tagName ?? "") || node.properties?.hidden || chrome(node))) value = "";
    else value = (node.children ?? []).map(visible).join(node.tagName && /^(?:div|li|p|h\d|article|section|tr|ul|br)$/u.test(node.tagName) ? " " : "");
    memo.set(node, value);
    return value;
  };
  const body = (function findBody(node: HastNode): HastNode | null {
    if (node.tagName === "body") return node;
    for (const child of node.children ?? []) { const hit = findBody(child); if (hit) return hit; }
    return null;
  })(tree) ?? tree;

  const nameIn = (block: HastNode): { name: string; node: HastNode } | null => {
    let heading: HastNode | null = null;
    let anchor: HastNode | null = null;
    let titled: HastNode | null = null;
    (function walk(node: HastNode, depth: number) {
      if (depth > 12) return;
      for (const child of node.children ?? []) {
        if (child.type !== "element" || SKIP_TAGS.has(child.tagName ?? "") || chrome(child)) continue;
        const own = clean(visible(child), 200);
        if (!heading && HEADINGS.has(child.tagName ?? "") && own.length >= 2 && !priceIn(own)) heading = child;
        else if (!titled && /(?:^|[\s_-])(?:title|name|product-?name|card__heading)(?:$|[\s_-])/iu.test(prop(child, "className")) && own.length >= 2 && own.length <= 140 && !priceIn(own)) titled = child;
        else if (!anchor && child.tagName === "a" && prop(child, "href") && own.length >= 3 && own.length <= 140 && !priceIn(own) && !/^(?:add to|buy|shop|view|learn|read|see|quick|more|cart|sign|log)/iu.test(own)) anchor = child;
        walk(child, depth + 1);
      }
    })(block, 0);
    const pick = (heading ?? titled ?? anchor) as HastNode | null;
    const name = pick ? clean(visible(pick), 140) : "";
    return pick && /\p{L}{3}/u.test(name) && !/^(?:continue|checkout|check out|reviews?|subscribe|your cart|free shipping|sign|log in)/iu.test(name) ? { name, node: pick } : null;
  };
  const firstLink = (block: HastNode, preferred: HastNode): string | null => {
    const hit = (node: HastNode): string | null => {
      if (node.tagName === "a" && prop(node, "href")) return link(prop(node, "href"), base);
      for (const child of node.children ?? []) { const found = hit(child); if (found) return found; }
      return null;
    };
    return hit(preferred) ?? hit(block);
  };

  const parents = new Map<HastNode, HastNode>();
  const prices: HastNode[] = [];
  (function walk(node: HastNode, depth: number) {
    if (depth > 120) return;
    for (const child of node.children ?? []) {
      parents.set(child, node);
      if (child.type === "text") { if (child.value && priceIn(child.value)) prices.push(child); continue; }
      if (child.type !== "element" || SKIP_TAGS.has(child.tagName ?? "") || child.properties?.hidden || chrome(child) ||
          child.properties?.ariaHidden === "true" || child.properties?.ariaHidden === true) continue;
      walk(child, depth + 1);
    }
  })(body, 0);

  const found: PageOffer[] = [];
  const claimed = new Set<HastNode>();
  for (const textNode of prices) {
    let block = parents.get(textNode);
    let chosen: { block: HastNode; name: string; node: HastNode } | null = null;
    for (let depth = 0; block && depth < 6 && block !== body; depth++, block = parents.get(block)) {
      if (countPrices(visible(block)) > 2) break; // "was $60 now $45" is fine; two products is not.
      const named = nameIn(block);
      if (named) { chosen = { block, ...named }; break; }
    }
    if (!chosen || claimed.has(chosen.block)) continue;
    claimed.add(chosen.block);
    const all = clean(visible(chosen.block), 600);
    const money = priceIn(clean(visible(textNode), 120));
    if (!money) continue;
    const description = clean(all.replace(chosen.name, " ").replace(priceBefore, " ").replace(priceAfter, " ").replace(NOISE, " "), 200);
    const tidy = description.replace(/^[\s\-–—|/:,.]+|[\s\-–—|/:,]+$/gu, "");
    found.push({
      name: chosen.name,
      description: tidy === chosen.name ? "" : usableDescription(tidy),
      price: money.price,
      currency: money.currency,
      url: firstLink(chosen.block, chosen.node),
      source: "page-text",
    });
    if (found.length >= MAX_OFFERS * 2) break;
  }
  return found;
}

function dedupe(offers: PageOffer[]): PageOffer[] {
  const seen = new Set<string>();
  const out: PageOffer[] = [];
  for (const offer of offers) {
    const key = `${offer.name.toLowerCase()}|${offer.price ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(offer);
    if (out.length >= MAX_OFFERS) break;
  }
  return out;
}

export function extractOffers(html: string, pageUrl: string): { offers: PageOffer[]; title: string; jsonLd: boolean } {
  const base = new URL(pageUrl);
  const tree = unified().use(rehypeParse).parse(html) as HastNode;
  const title = clean(pageFacts(tree).title ?? "", 160);
  const jsonLd = dedupe(jsonLdOffers(tree, base));
  if (jsonLd.length) return { offers: jsonLd, title, jsonLd: true };
  const microdata = dedupe(microdataOffers(tree, base));
  if (microdata.length) return { offers: microdata, title, jsonLd: false };
  return { offers: dedupe(pageTextOffers(tree, base)), title, jsonLd: false };
}

export interface ReadOptions { signal?: AbortSignal; maxBytes?: number }

export async function readPublicPage(input: string, fetcher: Fetcher, opts: ReadOptions = {}): Promise<PageRead | { error: string }> {
  let url: URL;
  try {
    url = websiteUrl(input);
  } catch {
    return { error: "Enter a public website address, like https://your-site.com." };
  }
  const maxBytes = opts.maxBytes ?? MAX_PAGE_BYTES;
  try {
    for (let hop = 0; hop <= 3; hop++) {
      const result = await fetcher(url, { accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", maxBytes, signal: opts.signal });
      if (result.redirect) {
        let next: URL;
        try {
          next = checkedUrl(new URL(result.redirect, url).href);
          if (!sameWebsite(url, next)) throw Error();
        } catch {
          return { error: "That address sends visitors to a different website. Enter the final address instead." };
        }
        url = next;
        continue;
      }
      if (result.status === 401 || result.status === 403 || result.status === 429)
        return { error: "That site doesn't let our reader in. Try a different page, like a product or services page." };
      if (result.status >= 400) return { error: GENERIC_ERROR };
      if (result.contentType && !/html|xml/iu.test(result.contentType)) return { error: "That address isn't a web page. Enter your site's address." };
      const html = result.body.length > maxBytes ? result.body.slice(0, maxBytes) : result.body;
      const { offers, title, jsonLd } = extractOffers(html, url.href);
      const probe = async (path: string, test: RegExp) => {
        try {
          const doc = await fetcher(new URL(path, url.origin), { accept: "text/plain,*/*;q=0.5", maxBytes: 200_000, signal: opts.signal });
          return doc.status === 200 && test.test(doc.body) && !/<html\b/iu.test(doc.body.slice(0, 500));
        } catch { return false; }
      };
      const [llmsTxt, sitemap] = await Promise.all([
        probe("/llms.txt", /^\s*#\s+\S/mu),
        probe("/sitemap.xml", /<(?:urlset|sitemapindex)\b/iu),
      ]);
      return { url: url.href, origin: url.origin, title, offers, signals: { jsonLd, llmsTxt, sitemap } };
    }
  } catch {
    return { error: GENERIC_ERROR };
  }
  return { error: "That site redirected too many times. Enter the final address instead." };
}
