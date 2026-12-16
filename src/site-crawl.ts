import { sameWebsite } from "./core/common.js";
import { publicFetch, type Fetcher } from "./fetcher.js";
import { address, discover, rankCandidates, robotPolicy, sitemapLinks, type Resource } from "./site-discovery.js";

export interface SitePage {
  url: string;
  html?: string;
  reason?: string;
  notes?: string[];
  /** The entry page asked not to be indexed. Reported as evidence, never as a skip. */
  noindex?: boolean;
}

export interface SiteSignals {
  robots: "found" | "missing" | "unavailable";
  sitemap: boolean;
  llmsTxt: boolean;
  agentCard: boolean;
  blockedBots: string[];
}

export interface SiteCrawl {
  pages: SitePage[];
  more: number;
  requests: number;
  bytes: number;
  cacheSeconds: number;
  selection: string[];
  /** Original public targets, including interrupted requests, for the daily sample. */
  attemptedSelection: string[];
  entryIsPublic: boolean;
  signals: SiteSignals;
}

interface CrawlOptions {
  signal: AbortSignal;
  selection?: string[];
  onProgress?: (checked: number, total: number) => void;
  fetcher?: Fetcher;
}

export const PAGE_LIMIT = 20;
const READ_LIMIT = 40;
const MAX_HTML = 5 * 1024 * 1024;
const MAX_SITEMAP = 2 * 1024 * 1024;
const MAX_METADATA = 512 * 1024;
const MIN_READ = 16 * 1024;
const MAX_TOTAL = 48 * 1024 * 1024;
const AI_BOTS = ["GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended"];
const CRAWL_MS = 25_000;
const timeoutReason = "The scan deadline was reached.";
const unsafeRedirect = "The redirect left the allowed site or URL format.";
type Kind = Resource | "text";
const accepts = { html: "text/html", robots: "text/plain", sitemap: "application/xml, text/xml", text: "text/plain, text/markdown, application/json" };

class Skip extends Error {
  constructor(message: string, readonly interrupted = false) { super(message); }
}

export function normalizeSiteUrl(input: string): string {
  try {
    const value = input.trim();
    return address(value.includes("://") ? value : "https://" + value).href;
  } catch {
    throw Error("Enter a public HTTPS page without private details, credentials or query parameters.");
  }
}

/** Collect public HTML only. The caller projects evidence and discards these bodies. */
export async function crawlSite(input: string, options: CrawlOptions): Promise<SiteCrawl> {
  const started = Date.now();
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(CRAWL_MS)]);
  const expired = () => signal.aborted || Date.now() >= started + CRAWL_MS;
  const fetcher = options.fetcher ?? publicFetch;
  const entry = new URL(normalizeSiteUrl(input));
  const result: SiteCrawl = {
    pages: [], more: 0, requests: 0, bytes: 0, cacheSeconds: 600,
    selection: [], attemptedSelection: [], entryIsPublic: entry.pathname === "/",
    signals: { robots: "missing", sitemap: false, llmsTxt: false, agentCard: false, blockedBots: [] },
  };
  const notes: string[] = [];
  const truncated = new Map<string, number>();
  const fixed = options.selection?.map(url => address(url));
  if (fixed && (!fixed.length || fixed.length > PAGE_LIMIT ||
      !sameWebsite(entry, fixed[0]!) || fixed.some(item => item.origin !== fixed[0]!.origin))) {
    throw Error("The stored page selection is invalid.");
  }
  let home = new URL("/", fixed?.[0] ?? entry);
  let policy: ReturnType<typeof robotPolicy>;
  let switchedHost = false;
  let pendingLinks: string[] = [];
  let discovered = 0;
  let reserved = 0;
  let completed = 0;
  const attempted = new Set<string>();
  const repeatable = new Set<string>();
  const visited = new Set<string>();
  const canonical = new Set<string>();
  const candidates = new Set<string>();
  const progress = () => options.onProgress?.(completed, fixed?.length ?? PAGE_LIMIT);
  const batchSize = () => Math.min(3, Math.max(1, Math.floor((MAX_TOTAL - result.bytes) / MAX_HTML)));

  // Reserve before awaiting the network. Concurrent readers share the same bounds.
  async function get(url: URL, kind: Kind) {
    if (expired()) throw new Skip(timeoutReason, true);
    const limit = kind === "html" ? MAX_HTML : kind === "sitemap" ? MAX_SITEMAP : MAX_METADATA;
    const maxBytes = Math.min(limit, MAX_TOTAL - result.bytes - reserved);
    if (result.requests >= READ_LIMIT || maxBytes < MIN_READ) throw new Skip("The shared request or byte limit was reached.", true);
    result.requests++;
    reserved += maxBytes;
    try {
      const file = await fetcher(url, { accept: accepts[kind], maxBytes, signal });
      const size = file.bytes ?? Buffer.byteLength(file.body);
      result.bytes += Math.min(maxBytes, size);
      if (kind === "html") result.cacheSeconds = Math.min(result.cacheSeconds, file.cacheSeconds ?? 600);
      if (expired()) throw new Skip(timeoutReason, true);
      if (file.truncated || size > maxBytes) truncated.set(url.href, maxBytes);
      return file;
    } catch (error) {
      // A broken stream can already have consumed bytes. Charge the full reservation.
      if (!(error instanceof Skip)) result.bytes += maxBytes;
      result.cacheSeconds = 0;
      if (error instanceof Skip) throw error;
      throw new Skip(expired() ? timeoutReason : "The HTTPS request failed or timed out.", true);
    } finally {
      reserved -= maxBytes;
    }
  }

  async function read(start: URL, kind: Resource, initial = false) {
    let url = start;
    for (let hop = 0; hop <= 3; hop++) {
      if (url.origin !== home.origin) throw new Skip(unsafeRedirect);
      if (kind !== "robots" && !policy.allows(url)) throw new Skip("The site’s robots.txt disallows this path.");
      if (visited.has(url.href)) throw new Skip("This address was already visited.");
      visited.add(url.href);
      const file = await get(url, kind);
      if (!file.redirect) return { url, file };
      try {
        const next = address(file.redirect, url, kind);
        if (next.origin !== home.origin) {
          // A single www alias is permitted only at entry. Fetch its own policy first.
          if (!initial || fixed || switchedHost || !sameWebsite(next, home)) throw new Skip(unsafeRedirect);
          switchedHost = true;
          home = new URL("/", next);
          if (kind === "html") policy = await loadPolicy();
        }
        url = next;
      } catch (error) {
        if (error instanceof Skip) throw error;
        throw new Skip(unsafeRedirect);
      }
    }
    throw new Skip("Too many redirects.");
  }

  function adopt(rules: ReturnType<typeof robotPolicy>) {
    result.signals.blockedBots = AI_BOTS.filter(bot => rules.blocks(bot));
    return rules;
  }

  async function loadPolicy() {
    const open = () => adopt(robotPolicy("", home));
    try {
      const { file } = await read(new URL("/robots.txt", home), "robots", true);
      if (file.status === 200) {
        try {
          const rules = adopt(robotPolicy(file.body, home));
          result.signals.robots = "found";
          return rules;
        } catch {
          result.signals.robots = "unavailable";
          result.cacheSeconds = 0;
          notes.push("robots.txt could not be read, so all paths were treated as allowed.");
          return open();
        }
      }
      if (file.status >= 400 && file.status < 500) {
        result.signals.robots = "missing";
        return open();
      }
      notes.push(`robots.txt returned HTTP ${file.status}, so all paths were treated as allowed.`);
    } catch (error) {
      if (expired()) throw new Skip(timeoutReason, true);
      notes.push(error instanceof Skip ? "robots.txt could not be fetched, so all paths were treated as allowed." : "robots.txt could not be read.");
    }
    result.signals.robots = "unavailable";
    result.cacheSeconds = 0;
    return open();
  }

  function consider(href: string, fromDirectory = false) {
    if (fromDirectory && href === entry.href) result.entryIsPublic = true;
    if (discovered >= 2000 || attempted.has(href) || visited.has(href) || canonical.has(href) || candidates.has(href)) return;
    const url = new URL(href);
    if (url.origin !== home.origin || !policy.allows(url) ||
        /^\/(?:app|blog|news|careers|legal|privacy|terms|press|about|contact|faq)(?:\/|\.|-|$)/i.test(url.pathname)) return;
    candidates.add(href);
    discovered++;
  }

  async function maps() {
    const queue = [...policy.maps, new URL("/sitemap.xml", home).href];
    let count = 0;
    while (queue.length && count < 4 && discovered < 2000 && !expired()) {
      const map = queue.shift()!;
      if (visited.has(map)) continue;
      count++;
      try {
        const { file, url } = await read(new URL(map), "sitemap");
        if (file.status === 404 || file.status === 410) continue;
        if (file.status !== 200) throw Error();
        const links = sitemapLinks(file.body, url, truncated.has(url.href));
        if (links.pages.length || links.maps.length) result.signals.sitemap = true;
        for (const href of links.pages) consider(href, true);
        queue.unshift(...rankCandidates(links.maps));
      } catch {
        // Navigation can still supply useful pages if the optional sitemap fails.
        result.cacheSeconds = 0;
      }
    }
  }

  async function probe(path: string, accept: (file: Awaited<ReturnType<typeof get>>) => boolean) {
    const url = new URL(path, home);
    if (!policy.allows(url)) return false;
    try {
      const file = await get(url, "text");
      return file.status === 200 && accept(file);
    } catch {
      return false;
    }
  }

  async function probes() {
    const text = (file: { contentType: string; body: string }) => !/html/i.test(file.contentType) && !!file.body.trim();
    const card = (file: { body: string }) => {
      try { const data = JSON.parse(file.body); return !!data && typeof data === "object"; } catch { return false; }
    };
    const [llms, agent] = await Promise.all([
      probe("/llms.txt", text),
      probe("/.well-known/agent-card.json", card),
    ]);
    result.signals.llmsTxt = llms;
    result.signals.agentCard = agent;
  }

  async function check(url: URL, initial = false): Promise<SitePage> {
    const target = url.href;
    attempted.add(url.href);
    candidates.delete(url.href);
    try {
      const response = await read(url, "html", initial);
      url = response.url;
      const { file } = response;
      if (file.status !== 200) throw new Skip("The page did not return HTTP 200.", file.status === 429 || file.status >= 500);
      if (!/^text\/html(?:\s*;|$)/i.test(file.contentType) || !file.body.trim())
        throw new Skip("No readable HTML was returned.");
      const facts = discover(file.body, url);
      const noindex = facts.noindex || !!file.noindex;
      if (noindex && !initial) throw new Skip("The publisher marked this page noindex.");
      // An unlisted entry cannot supply shared links or suppress the public homepage
      // by declaring it as a canonical URL. Wait for independent discovery first.
      const isHome = url.href === home.href || (initial && entry.pathname === "/");
      if (initial && !isHome) {
        if (!file.nofollow && !noindex) pendingLinks = facts.links;
      } else {
        if (canonical.has(facts.canonical ?? url.href)) throw new Skip("Another page has the same canonical URL.");
        canonical.add(facts.canonical ?? url.href);
        if (!file.nofollow && !noindex) for (const href of facts.links) consider(href, isHome);
      }
      repeatable.add(target);
      const cut = truncated.get(url.href);
      const page: SitePage = { url: url.href, html: file.body };
      if (cut) page.notes = [`Page truncated at ${Number((cut / 1048576).toFixed(1))} MB`];
      if (noindex) page.noindex = true;
      return page;
    } catch (error) {
      result.cacheSeconds = 0;
      if (error instanceof Skip && error.interrupted) repeatable.add(target);
      return { url: url.href, reason: error instanceof Skip ? error.message : "The HTML could not be safely parsed." };
    } finally {
      completed++;
      progress();
    }
  }

  try {
    policy = await loadPolicy();
  } catch (error) {
    result.pages.push({ url: (fixed?.[0] ?? entry).href, reason: (error as Skip).message });
    result.cacheSeconds = 0;
    return result;
  }

  if (fixed) {
    // Recheck only the stored selection, regardless of new links or a different start page.
    await probes();
    for (let i = 0; i < fixed.length;) {
      const batch = fixed.slice(i, i + batchSize());
      result.pages.push(...await Promise.all(batch.map(url => check(url))));
      i += batch.length;
    }
  } else {
    result.pages.push(await check(new URL(entry.pathname, home), true));
    const needHome = entry.pathname !== "/" && !visited.has(home.href) && !attempted.has(home.href);
    await Promise.all([
      probes(),
      needHome ? check(home).then(page => result.pages.push(page)) : undefined,
      maps(),
    ]);
    if (result.entryIsPublic) for (const href of pendingLinks) consider(href);
    const sampled: string[] = [];
    while (result.pages.length < PAGE_LIMIT && !expired()) {
      for (const candidate of candidates) {
        if (visited.has(candidate) || canonical.has(candidate)) candidates.delete(candidate);
      }
      const batch = rankCandidates([...candidates], sampled).slice(0, Math.min(batchSize(), PAGE_LIMIT - result.pages.length));
      if (!batch.length) break;
      sampled.push(...batch);
      result.pages.push(...await Promise.all(batch.map(href => check(new URL(href)))));
    }
  }

  result.more = [...candidates].filter(href => !visited.has(href) && !canonical.has(href)).length;
  result.selection = result.pages.filter((page, index) =>
    page.html && (fixed || index !== 0 || result.entryIsPublic || page.url === home.href)).map(page => page.url);
  // Keep the original public link, never a redirect destination supplied by the server.
  result.attemptedSelection = [...attempted]
    .filter((url, index) => repeatable.has(url) && (fixed || index !== 0 || result.entryIsPublic))
    .map(url => new URL(new URL(url).pathname, home).href);
  if (expired()) result.cacheSeconds = 0;
  const first = result.pages[0];
  if (first && notes.length) first.notes = [...notes, ...first.notes ?? []];
  return result;
}
