import { sameWebsite } from "./core/common.js";
import { publicFetch, type Fetcher } from "./fetcher.js";
import { address, discover, rankCandidates, robotPolicy, sitemapLinks, type Resource } from "./site-discovery.js";

export interface SitePage {
  url: string;
  html?: string;
  reason?: string;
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
}

interface CrawlOptions {
  signal: AbortSignal;
  selection?: string[];
  onProgress?: (checked: number, total: number) => void;
  fetcher?: Fetcher;
}

export const PAGE_LIMIT = 20;
const READ_LIMIT = 32;
const MAX_HTML = 1536 * 1024;
const MAX_METADATA = 512 * 1024;
const MAX_TOTAL = 12 * 1024 * 1024;
const CRAWL_MS = 25_000;
const timeoutReason = "The scan deadline was reached.";
const unsafeRedirect = "The redirect left the allowed site or URL format.";
const accepts = { html: "text/html", robots: "text/plain", sitemap: "application/xml, text/xml" };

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
  };
  const fixed = options.selection?.map(url => address(url));
  if (fixed && (!fixed.length || fixed.length > PAGE_LIMIT ||
      !sameWebsite(entry, fixed[0]!) || fixed.some(item => item.origin !== fixed[0]!.origin))) {
    throw Error("The stored page selection is invalid.");
  }
  let home = new URL("/", fixed?.[0] ?? entry);
  let policy: ReturnType<typeof robotPolicy>;
  let switchedHost = false;
  let policyUnavailable = false;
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
  async function get(url: URL, kind: Resource) {
    if (expired()) throw new Skip(timeoutReason, true);
    const limit = kind === "html" ? MAX_HTML : MAX_METADATA;
    const maxBytes = Math.min(limit, MAX_TOTAL - result.bytes - reserved);
    if (result.requests >= READ_LIMIT || maxBytes <= 0) throw new Skip("The shared request or byte limit was reached.", true);
    result.requests++;
    reserved += maxBytes;
    try {
      const file = await fetcher(url, { accept: accepts[kind], maxBytes, signal });
      const size = file.bytes ?? Buffer.byteLength(file.body);
      result.bytes += Math.min(maxBytes, size);
      result.cacheSeconds = Math.min(result.cacheSeconds, file.cacheSeconds ?? 600);
      const absent = kind !== "html" && (file.status === 404 || file.status === 410);
      // Fetch never sends, stores or forwards cookies. A public HTML response
      // can set one anyway. Read it only on an explicit public declaration,
      // without caching the report or weakening page/A2A checks.
      if (file.privateResponse && !absent) {
        // Cache directives govern reuse. A plain robots file can still
        // restrict this anonymous request, even when it cannot be stored.
        const policyOnly = kind === "robots" && file.status === 200 && /^text\/plain(?:\s*;|$)/i.test(file.contentType);
        if (!policyOnly && !(kind === "html" && file.publicBody))
          throw new Skip("The response was private or set a cookie.");
        result.cacheSeconds = 0;
      }
      if (kind === "html" && file.noindex) throw new Skip("The publisher marked this page noindex.");
      if (expired()) throw new Skip(timeoutReason, true);
      if (file.truncated || size > maxBytes) throw new Skip("The page exceeded the available size limit.", maxBytes < limit);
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
          if (kind === "html") {
            policyUnavailable = true;
            policy = await loadPolicy();
            policyUnavailable = false;
          }
        }
        url = next;
      } catch (error) {
        if (error instanceof Skip) throw error;
        throw new Skip(unsafeRedirect);
      }
    }
    throw new Skip("Too many redirects.");
  }

  async function loadPolicy() {
    try {
      const { file } = await read(new URL("/robots.txt", home), "robots", true);
      if (file.status === 404 || file.status === 410) return robotPolicy("", home);
      if (file.status !== 200 || file.body.includes("\uFFFD")) throw Error();
      const rules = robotPolicy(file.body, home);
      return file.privateResponse ? { ...rules, maps: [] } : rules;
    } catch {
      throw new Skip(expired() ? timeoutReason : "Could not verify the site’s robots.txt permissions.");
    }
  }

  function consider(href: string, fromDirectory = false) {
    if (fromDirectory && href === entry.href) result.entryIsPublic = true;
    if (discovered >= 500 || attempted.has(href) || visited.has(href) || canonical.has(href) || candidates.has(href)) return;
    const url = new URL(href);
    if (url.origin !== home.origin || !policy.allows(url) ||
        /^\/(?:app|blog|news|careers|legal|privacy|terms|press|about|contact|faq)(?:\/|\.|-|$)/i.test(url.pathname)) return;
    candidates.add(href);
    discovered++;
  }

  async function maps() {
    const queue = [...policy.maps, new URL("/sitemap.xml", home).href];
    let count = 0;
    while (queue.length && count < 3 && discovered < 500 && !expired()) {
      const map = queue.shift()!;
      if (visited.has(map)) continue;
      count++;
      try {
        const { file, url } = await read(new URL(map), "sitemap");
        if (file.status === 404 || file.status === 410) continue;
        if (file.status !== 200) throw Error();
        const links = sitemapLinks(file.body, url);
        for (const href of links.pages) consider(href, true);
        queue.unshift(...rankCandidates(links.maps));
      } catch {
        // Navigation can still supply useful pages if the optional sitemap fails.
        result.cacheSeconds = 0;
      }
    }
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
      if (facts.noindex) throw new Skip("The publisher marked this page noindex.");
      // An unlisted entry cannot supply shared links or suppress the public homepage
      // by declaring it as a canonical URL. Wait for independent discovery first.
      const isHome = url.href === home.href || (initial && entry.pathname === "/");
      if (initial && !isHome) {
        if (!file.nofollow) pendingLinks = facts.links;
      } else {
        if (canonical.has(facts.canonical ?? url.href)) throw new Skip("Another page has the same canonical URL.");
        canonical.add(facts.canonical ?? url.href);
        if (!file.nofollow) for (const href of facts.links) consider(href, isHome);
      }
      repeatable.add(target);
      return { url: url.href, html: file.body };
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
    for (let i = 0; i < fixed.length;) {
      const batch = fixed.slice(i, i + batchSize());
      result.pages.push(...await Promise.all(batch.map(url => check(url))));
      i += batch.length;
    }
  } else {
    result.pages.push(await check(new URL(entry.pathname, home), true));
    if (policyUnavailable) return result;
    const needHome = entry.pathname !== "/" && !visited.has(home.href) && !attempted.has(home.href);
    await Promise.all([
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
  return result;
}
