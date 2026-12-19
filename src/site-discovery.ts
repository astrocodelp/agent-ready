import rehypeParse from "rehype-parse";
import { SaxesParser } from "saxes";
import { unified } from "unified";
import { checkedUrl } from "./core/card.js";
import type { HastNode } from "./core/website.js";

export type Resource = "html" | "robots" | "sitemap";
const tracking = /^(?:utm_[a-z0-9_]+|gclid|fbclid|msclkid|dclid|mc_cid|mc_eid)$/iu;
const privatePath = /(?:^|[/._-])(?:admin|account|myaccount|sign[-_]?(?:in|up|out)|register|log[-_]?(?:in|out)|auth|oauth|sso|profile|users?|customers?|members?|session|secret|signature|token|key|password|reset|invite|private|internal|dashboard|preview|api)(?:$|[/._-])/iu;
const actionPath = /(?:^|[/._-])(?:cart|basket|check[-_]?out|orders?|pay|payments?|billing|subscribe|unsubscribe|delete|remove|download|reserve|book|bookings?|buy|purchase|add[-_]?to[-_]?cart|schedule|confirm|cancel|redeem)(?:$|[/._-])/iu;
const sitemapQueryKey = /^(?:page|paged|p|part|offset|limit|sitemap|section|type|feed|lang|language|id)$/iu;
const sitemapQueryValue = /^[a-z0-9][a-z0-9._-]{0,127}$/iu;

/** No credentials, ambiguous encodings, opaque keys, action routes or arbitrary query strings. */
export function address(raw: string, base?: URL, kind: Resource = "html"): URL {
  if (!raw || raw.length > 1024 || /[\s\\]/u.test(raw)) throw Error();
  const url = new URL(raw, base);
  const sitemapQuery = new URLSearchParams();
  if (kind === "sitemap") {
    let count = 0;
    for (const [key, value] of url.searchParams) {
      if (tracking.test(key)) continue;
      if (++count > 8 || !sitemapQueryKey.test(key) || !sitemapQueryValue.test(value) ||
          privatePath.test(key) || actionPath.test(key)) throw Error();
      sitemapQuery.append(key, value);
    }
  } else {
    for (const key of url.searchParams.keys()) if (!tracking.test(key)) throw Error();
  }
  url.hash = "";
  url.search = "";
  checkedUrl(url.href);
  if (/%2f/i.test(url.pathname)) throw Error();
  const path = decodeURIComponent(url.pathname).normalize("NFKC");
  if (/[\p{Cc}\p{Cf}\\?#@%;&=]/u.test(path) || /\/\.|\/\//u.test(path) ||
      /[a-z0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/iu.test(path) ||
      privatePath.test(path) || actionPath.test(path)) throw Error();
  if (kind === "robots" && path !== "/robots.txt") throw Error();
  if (kind === "html" && /\.[a-z][a-z0-9]{0,15}\/?$/iu.test(path) &&
      !/\.(?:html?|xhtml|php|aspx?|jsp)\/?$/iu.test(path)) throw Error();
  // Sitemap endpoints often use non-.xml paths and pagination queries. The
  // query is attached only after checkedUrl has validated the public origin.
  if (kind === "sitemap") url.search = sitemapQuery.toString();
  return url;
}

function local(raw: string, base: URL, kind: Resource = "html"): URL | undefined {
  try {
    const url = address(raw, base, kind);
    return url.origin === base.origin ? url : undefined;
  } catch { return undefined; }
}

interface Rule {
  allow: boolean;
  length: number;
  matches: (path: string) => boolean;
}

// Match only literal runs, * and terminal $. Never compile an origin-supplied regex.
function matcher(pattern: string) {
  const end = pattern.endsWith("$");
  const parts = (end ? pattern.slice(0, -1) : pattern).split(/\*+/);
  if (parts.length > 32) throw Error();
  const first = parts.shift()!;
  if (!parts.length) return (path: string) => end ? path === first : path.startsWith(first);
  const last = end ? parts.pop()! : "";
  return (path: string) => {
    if (!path.startsWith(first) || !path.endsWith(last)) return false;
    let offset = first.length;
    for (const part of parts) {
      const at = path.indexOf(part, offset);
      if (at < 0) return false;
      offset = at + part.length;
    }
    return offset + last.length <= path.length;
  };
}

/** Combine AgentReady groups, falling back to * only in the absence of an exact group. */
export function robotPolicy(text: string, origin: URL) {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  const maps = new Set<string>();
  let mapRejected = false;
  let group: (typeof groups)[number] | undefined;
  let previousAgent = false;
  const clean = text.replace(/^\uFEFF/, "").replace(/\uFFFD/g, "");
  if (/<(?:!doctype|html|body)\b/i.test(clean)) throw Error();
  for (const line of clean.split(/[\r\n]/).slice(0, 10_000)) {
    const content = line.split("#", 1)[0]!.trim();
    const colon = content.indexOf(":");
    if (colon < 0) continue;
    const key = content.slice(0, colon).trim().toLowerCase();
    const value = content.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!previousAgent) {
        group = { agents: [], rules: [] };
        groups.push(group);
      }
      group!.agents.push(value.toLowerCase());
    } else if (key === "sitemap") {
      if (maps.size >= 3) {
        mapRejected = true;
      } else {
        const url = value ? local(value, origin, "sitemap") : undefined;
        if (url) maps.add(url.href);
        else mapRejected = true;
      }
    } else if ((key === "disallow" || key === "allow") && value && group && value.length <= 2048) {
      let pattern = value;
      try { pattern = decodeURI(value); } catch { /* keep the literal pattern */ }
      if (!pattern.startsWith("/") && !pattern.startsWith("*")) continue;
      try {
        group.rules.push({ allow: key === "allow", length: pattern.length, matches: matcher(pattern) });
      } catch { /* an over-complex pattern is ignored */ }
    }
    previousAgent = key === "user-agent";
  }
  const rulesFor = (agent: string) => {
    const exact = groups.filter(g => g.agents.includes(agent));
    return (exact.length ? exact : groups.filter(g => g.agents.includes("*")))
      .flatMap(g => g.rules).slice(0, 2000)
      .sort((a, b) => b.length - a.length || Number(b.allow) - Number(a.allow));
  };
  const rules = rulesFor("agentready");
  return {
    maps: [...maps],
    mapRejected,
    allows(url: URL) {
      let path = url.pathname;
      try { path = decodeURI(path); } catch { /* match the raw path */ }
      return rules.find(rule => rule.matches(path))?.allow ?? true;
    },
    blocks(agent: string, path = "/") {
      return rulesFor(agent.toLowerCase()).find(rule => rule.matches(path))?.allow === false;
    },
  };
}

/** Read only direct <loc> entries. Ignore extension data such as images. */
export function sitemapLinks(body: string, base: URL, partial = false) {
  const parser = new SaxesParser({ xmlns: true });
  const stack: string[] = [];
  const maps = new Set<string>();
  const pages = new Set<string>();
  const lastmods: string[] = [];
  let root = "";
  let complete = false;
  let text = "";
  parser.on("doctype", () => { throw Error(); });
  parser.on("opentag", tag => {
    if (stack.length > 20) throw Error();
    if (!stack.length) root = tag.local;
    stack.push(tag.local);
    text = "";
  });
  const append = (value: string) => { if (text.length <= 1024) text += value; };
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", () => {
    if (stack.length === 3 && stack[2] === "loc") {
      if (stack[0] === "urlset" && stack[1] === "url" && pages.size < 500) {
        const url = local(text.trim(), base);
        if (url) pages.add(url.href);
      } else if (stack[0] === "sitemapindex" && stack[1] === "sitemap" && maps.size < 50) {
        const url = local(text.trim(), base, "sitemap");
        if (url) maps.add(url.href);
      }
    } else if (stack.length === 3 && stack[0] === "urlset" && stack[1] === "url" && stack[2] === "lastmod" &&
        lastmods.length < 500) {
      const date = /^\d{4}-\d{2}-\d{2}/.exec(text.trim())?.[0];
      if (date) lastmods.push(date);
    }
    stack.pop();
    text = "";
  });
  try {
    parser.write(body).close();
    complete = true;
  } catch (error) {
    if (!partial || (!pages.size && !maps.size)) throw error;
  }
  return {
    maps: [...maps],
    pages: [...pages],
    lastmods,
    // A valid sitemap can be empty or contain only URLs this crawl may not
    // fetch. Its existence is still verified, so it must not be called absent.
    valid: complete && (root === "urlset" || root === "sitemapindex"),
  };
}

export function discover(html: string, page: URL) {
  const tree = unified().use(rehypeParse).parse(html) as HastNode;
  const links = new Set<string>();
  const discovery = new Set<string>();
  let base: URL | undefined = page;
  let canonical: string | undefined;
  let noindex = false, nofollow = false, count = 0;
  let webmcp = false, mcpLink = false;
  let markdownMirror = false, aiCatalogLink = false;
  let codeBlocks = 0, taggedCodeBlocks = 0;
  const discoveryPath = /(?:^|\/)(?:llms\.txt|openapi\.(?:json|ya?ml)|agents?\.md|\.well-known\/[^?#]*|ai-catalog\.json)$/i;
  const recordDiscovery = (href: string) => {
    try {
      const url = new URL(href, base ?? page);
      if (url.origin === page.origin && discoveryPath.test(url.pathname)) discovery.add(url.pathname);
    } catch { /* ignore malformed links */ }
  };
  const languageClass = (value: unknown) => /\b(?:language-|lang-)[a-z0-9_+-]+/i.test(String(value ?? ""));
  function walk(node: HastNode, depth: number): string {
    if (++count > 500_000 || depth > 512) return "";
    const tag = node.tagName ?? "";
    const p = node.properties ?? {};
    if (tag === "meta" && /^(?:robots|agentready)$/i.test(String(p.name))) {
      noindex ||= /\b(?:noindex|none)\b/i.test(String(p.content));
      nofollow ||= /\b(?:nofollow|none)\b/i.test(String(p.content));
    }
    if (tag === "base" && typeof p.href === "string") base = local(p.href, page);
    if (tag === "link" && /\bcanonical\b/i.test(String(p.rel)) && typeof p.href === "string" && base)
      canonical = local(p.href, base)?.href;
    if (tag === "link") {
      const rel = Array.isArray(p.rel) ? p.rel.map(String) : [String(p.rel ?? "")];
      const relText = rel.join(" ");
      if (rel.some(value => /\bmcp\b/iu.test(value))) mcpLink = true;
      if (/\bai-catalog\b/i.test(relText)) {
        aiCatalogLink = true;
        if (typeof p.href === "string") recordDiscovery(p.href);
      }
      if (/\balternate\b/i.test(relText) && /^text\/markdown\b/i.test(String(p.type ?? ""))) markdownMirror = true;
      if (typeof p.href === "string") recordDiscovery(p.href);
    }
    if (tag === "a" && typeof p.href === "string") recordDiscovery(p.href);
    if (tag === "pre") {
      codeBlocks++;
      let tagged = languageClass(p.className);
      const visit = (children: HastNode[] | undefined) => {
        for (const child of children ?? []) {
          if (child.tagName === "code" && languageClass(child.properties?.className)) tagged = true;
          if (child.children) visit(child.children);
        }
      };
      visit(node.children);
      if (tagged) taggedCodeBlocks++;
    }
    if (tag === "form") {
      const tool = typeof p.toolName === "string" ? p.toolName : typeof p.toolname === "string" ? p.toolname : "";
      if (tool.trim()) webmcp = true;
    }
    if (tag === "script" && typeof p.src !== "string") {
      let source = "";
      for (const child of node.children ?? []) {
        if (child.type === "text" && child.value) source += child.value;
        if (source.length > 500_000) break;
      }
      if (/\bmodelContext\b/u.test(source)) webmcp = true;
    }
    if (["template", "script", "style", "noscript", "iframe", "svg"].includes(tag) ||
        p.hidden !== undefined || p.ariaHidden === true || p.ariaHidden === "true") return "";
    if (node.type === "text") return node.value?.slice(0, 100) ?? "";
    let label = "";
    for (const child of node.children ?? []) {
      const part = walk(child, depth + 1);
      if (label.length < 100) label += part;
    }
    if (tag === "a" && typeof p.href === "string" && links.size < 500 && base &&
        p.download === undefined && p.onClick === undefined && !p.href.startsWith("#") &&
        !/\b(?:nofollow|sponsored|ugc)\b/i.test(String(p.rel)) &&
        !/^\s*(?:buy|order|reserve|book|pay|purchase|checkout|schedule|add to cart|request a quote)\b/i.test(label)) {
      const url = local(p.href, base);
      if (url) links.add(url.href);
    }
    return label.slice(0, 100);
  }
  walk(tree, 0);
  return {
    canonical, noindex, links: nofollow ? [] : [...links], webmcp, mcpLink,
    markdownMirror, aiCatalogLink, discoveryLinks: [...discovery],
    codeBlocks, taggedCodeBlocks,
  };
}

// Prefer detail pages, then category/pricing pages, then other landing pages.
// Cycle through each category once before taking another page of the same kind.
export function rankCandidates(candidates: string[], sampled: string[] = []): string[] {
  const counts = new Map<string, number>();
  const position = (href: string) => {
    const path = new URL(href).pathname.toLowerCase().replace(/\/$/, "");
    const editorial = /\/(?:docs?|documentation|library|blog|help|support|resources|compare|guides?|articles?|tutorials?)(?:\/|$)/.test(path);
    const detail = /\/(?:products?|services?|offers?|plans?|items?|shop|store|catalog|marketplace|p)\//.test(path);
    const category = /\/(?:products?|services?|offers?|plans?|items?|shop|store|catalog|marketplace|consulting|pricing|prices|categories|collections?)(?:[/.]|$)/.test(path);
    const landing = /\/(?:for|solutions|industries|use-cases)\//.test(path) ||
      /(?:-|\/)(?:services?|solutions?|products?|commerce|store|shop|studio|agency|platform|hosting|subscriptions?)$/.test(path);
    const rank = editorial ? 5 : detail ? 0 : category ? 1 : landing ? 2 : path.lastIndexOf("/") === 0 ? 3 : 4;
    const key = rank + path.slice(0, path.lastIndexOf("/"));
    const round = counts.get(key) ?? 0;
    counts.set(key, round + 1);
    return { href, rank, round };
  };
  sampled.forEach(position);
  return candidates.sort().map(position)
    .sort((a, b) => a.rank - b.rank || a.round - b.round)
    .map(item => item.href);
}
