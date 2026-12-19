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
  /** Characters of readable text in the raw HTML, when that is almost nothing. */
  thinText?: number;
  /** A canonical URL that names a different page. */
  canonicalElsewhere?: string;
}

export interface SitemapDates {
  urls: number;
  dated: number;
  distinct: number;
  newest: string | null;
}

/** "absent" only when every candidate answered 404/410 (or a non-file page). Errors, timeouts and budget are "unverified". */
export type ProbeState = "found" | "absent" | "unverified";

export interface SiteSignals {
  robots: "found" | "missing" | "unavailable";
  sitemap: ProbeState;
  llmsTxt: ProbeState;
  promptTxt: ProbeState;
  agentCard: ProbeState;
  mcp: ProbeState;
  webmcp: ProbeState;
  /** AgentReady v2.0.1 discovery probes. */
  aiCatalog: ProbeState;
  openapi: ProbeState;
  oauth: ProbeState;
  serverCard: ProbeState;
  nlweb: ProbeState;
  markdownMirror: ProbeState;
  sitemapInRobots: boolean;
  aiCatalogLinked: boolean;
  notFoundStatus: "404" | "200" | "unverified";
  /** Answer-time crawlers (search and user agents) that robots.txt blocks on a key path. */
  blockedBots: string[];
  /** Training-only crawlers that robots.txt blocks. A choice, not an error. */
  blockedTrainingBots?: string[];
  /** Key paths blocked for each blocked crawler. */
  blockedPaths?: Record<string, string[]>;
  sitemapDates?: SitemapDates;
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
// Robots, sitemaps and probes have their own budget so page reads can never starve them.
const META_LIMIT = 24;
const META_BYTES = 8 * 1024 * 1024;
// Discovery probes have a reserved share so large sitemaps cannot starve them.
const PROBE_LIMIT = 16;
const PROBE_BYTES = 2 * 1024 * 1024;
// Crawler roles follow OpenAEO's site checks (MIT, https://github.com/wespreadjam/openaeo).
// Answer bots fetch pages, or build the index, when an assistant answers a question. Google-Extended
// also controls Gemini grounding, so it counts here. Blocking a training-only bot is a publisher's choice.
export const ANSWER_BOTS = [
  "OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "Perplexity-User", "Claude-SearchBot", "Claude-User",
  "Googlebot", "Google-Extended", "Bingbot", "DuckAssistBot", "MistralAI-User",
];
export const TRAINING_BOTS = ["GPTBot", "ClaudeBot", "Meta-ExternalAgent", "Amazonbot", "Applebot-Extended"];
const KEY_PATHS = ["/", "/pricing", "/blog/", "/docs/"];
/** Below this many characters of readable text, the raw HTML is effectively empty for crawlers without JavaScript. */
export const THIN_TEXT = 200;

export function readableLength(html: string) {
  return html
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim().length;
}

const samePage = (a: string, b: string) => {
  const clean = (href: string) => { const url = new URL(href); url.hash = ""; return url.href.replace(/\/$/, ""); };
  try { return clean(a) === clean(b); } catch { return a === b; }
};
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
    signals: {
      robots: "missing", sitemap: "unverified", llmsTxt: "unverified", promptTxt: "unverified",
      agentCard: "unverified", mcp: "unverified", webmcp: "unverified",
      aiCatalog: "unverified", openapi: "unverified", oauth: "unverified", serverCard: "unverified",
      nlweb: "unverified", markdownMirror: "unverified", sitemapInRobots: false,
      aiCatalogLinked: false, notFoundStatus: "unverified", blockedBots: [],
    },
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
  let metaRequests = 0;
  let metaBytes = 0;
  let metaReserved = 0;
  let probeRequests = 0;
  let probeBytes = 0;
  let probeReserved = 0;
  let htmlRequests = 0;
  let htmlBytes = 0;
  let completed = 0;
  const attempted = new Set<string>();
  const repeatable = new Set<string>();
  const visited = new Set<string>();
  const canonical = new Set<string>();
  const candidates = new Set<string>();
  const progress = () => options.onProgress?.(completed, fixed?.length ?? PAGE_LIMIT);
  const batchSize = () => Math.min(3, Math.max(1, Math.floor((MAX_TOTAL - META_BYTES - htmlBytes) / MAX_HTML)));

  // Reserve before awaiting the network. Page reads, robots/sitemaps and
  // discovery probes have separate budgets, so one cannot starve another.
  async function get(url: URL, kind: Kind) {
    if (expired()) throw new Skip(timeoutReason, true);
    const meta = kind !== "html";
    const probe = kind === "text";
    const limit = kind === "html" ? MAX_HTML : kind === "sitemap" ? MAX_SITEMAP : MAX_METADATA;
    const room = probe
      ? PROBE_BYTES - probeBytes - probeReserved
      : meta
        ? META_BYTES - PROBE_BYTES - metaBytes - metaReserved
        : MAX_TOTAL - META_BYTES - htmlBytes - reserved;
    const maxBytes = Math.min(limit, room);
    const requests = probe ? probeRequests : meta ? metaRequests : htmlRequests;
    const requestLimit = probe ? PROBE_LIMIT : meta ? META_LIMIT - PROBE_LIMIT : READ_LIMIT;
    if (requests >= requestLimit || maxBytes < MIN_READ) {
      throw new Skip("The shared request or byte limit was reached.", true);
    }
    result.requests++;
    if (probe) { probeRequests++; probeReserved += maxBytes; }
    else if (meta) { metaRequests++; metaReserved += maxBytes; }
    else { htmlRequests++; reserved += maxBytes; }
    const charge = (bytes: number) => {
      result.bytes += bytes;
      if (probe) probeBytes += bytes;
      else if (meta) metaBytes += bytes;
      else htmlBytes += bytes;
    };
    try {
      const file = await fetcher(url, { accept: accepts[kind], maxBytes, signal });
      const size = file.bytes ?? Buffer.byteLength(file.body);
      charge(Math.min(maxBytes, size));
      if (kind === "html") result.cacheSeconds = Math.min(result.cacheSeconds, file.cacheSeconds ?? 600);
      if (expired()) throw new Skip(timeoutReason, true);
      if (file.truncated || size > maxBytes) truncated.set(url.href, maxBytes);
      return file;
    } catch (error) {
      // A broken stream can already have consumed bytes. Charge the full reservation.
      if (!(error instanceof Skip)) charge(maxBytes);
      result.cacheSeconds = 0;
      if (error instanceof Skip) throw error;
      throw new Skip(expired() ? timeoutReason : "The HTTPS request failed or timed out.", true);
    } finally {
      if (probe) probeReserved -= maxBytes;
      else if (meta) metaReserved -= maxBytes;
      else reserved -= maxBytes;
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
    const blockedPaths: Record<string, string[]> = {};
    for (const bot of [...ANSWER_BOTS, ...TRAINING_BOTS]) {
      const paths = KEY_PATHS.filter(path => rules.blocks(bot, path));
      if (paths.length) blockedPaths[bot] = paths;
    }
    result.signals.blockedBots = ANSWER_BOTS.filter(bot => blockedPaths[bot]);
    result.signals.blockedTrainingBots = TRAINING_BOTS.filter(bot => blockedPaths[bot]);
    result.signals.blockedPaths = blockedPaths;
    result.signals.sitemapInRobots = rules.maps.length > 0;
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

  const retryable = (status: number) => status === 408 || status === 429 || status >= 500;
  const missing = (status: number) => status === 404 || status === 410;

  /** One metadata read with a single retry for errors, timeouts, 429 and 5xx. */
  async function readMeta<T extends { status: number }>(run: () => Promise<T>, forget: string[]): Promise<T | undefined> {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) forget.forEach(href => visited.delete(href));
      try {
        const file = await run();
        if (!retryable(file.status) || attempt) return file;
      } catch (error) {
        if (expired() || (error instanceof Skip && !error.interrupted) || attempt) return undefined;
      }
    }
    return undefined;
  }

  async function maps() {
    const queue = [...policy.maps, new URL("/sitemap.xml", home).href];
    let count = 0;
    let found = false;
    const dates: string[] = [];
    let listed = 0;
    let unverified = policy.mapRejected || (policy.maps.length === 0 && result.signals.robots === "unavailable");
    while (queue.length && count < 4 && discovered < 2000 && !expired()) {
      const map = queue.shift()!;
      if (visited.has(map)) continue;
      count++;
      const reply = await readMeta(async () => {
        const response = await read(new URL(map), "sitemap");
        return { ...response, status: response.file.status };
      }, [map]);
      if (!reply) { unverified = true; continue; }
      const { file, url } = reply;
      if (missing(file.status)) continue;
      if (file.status !== 200) { unverified = true; continue; }
      try {
        const links = sitemapLinks(file.body, url, truncated.has(url.href));
        if (links.valid || links.pages.length || links.maps.length) found = true;
        listed += links.pages.length;
        dates.push(...links.lastmods);
        for (const href of links.pages) consider(href, true);
        queue.unshift(...rankCandidates(links.maps));
      } catch {
        // An HTML page at the sitemap address is a missing sitemap; broken XML is unclear.
        if (!/html/i.test(file.contentType)) unverified = true;
      }
    }
    if (queue.length && !found) unverified = true;
    result.signals.sitemap = found ? "found" : unverified || expired() ? "unverified" : "absent";
    if (found && listed) {
      const sorted = [...new Set(dates)].sort();
      result.signals.sitemapDates = { urls: listed, dated: dates.length, distinct: sorted.length, newest: sorted.at(-1) ?? null };
    }
    if (result.signals.sitemap === "unverified") {
      result.cacheSeconds = 0;
      notes.push("Couldn't read the sitemap this time.");
    }
  }

  async function probe(
    path: string,
    accept: (file: Awaited<ReturnType<typeof get>>) => boolean,
    presentStatuses: number[] = [],
  ): Promise<ProbeState> {
    const url = new URL(path, home);
    if (!policy.allows(url)) return "unverified";
    const file = await readMeta(() => get(url, "text"), []);
    if (!file) return "unverified";
    if (file.status === 200) return accept(file) ? "found" : "absent";
    if (presentStatuses.includes(file.status)) return "found";
    return missing(file.status) ? "absent" : "unverified";
  }

  async function probes() {
    const text = (file: { contentType: string; body: string }) => !/html/i.test(file.contentType) && !!file.body.trim();
    const card = (file: { body: string }) => {
      try { const data = JSON.parse(file.body); return !!data && typeof data === "object"; } catch { return false; }
    };
    // These discovery files are checked on every scan, independently of the
    // 20-page HTML sample. Run them together so one slow file cannot prevent
    // the others from being attempted. The first four keep their original
    // order for existing callers and tests.
    const [llms, prompt] = await Promise.all([
      probe("/llms.txt", text),
      probe("/prompt.txt", text),
    ]);
    const [agent, mcpFile] = await Promise.all([
      probe("/.well-known/agent-card.json", card),
      probe("/.well-known/mcp.json", card),
    ]);
    const [aiCatalog, openapi] = await Promise.all([
      probe("/.well-known/ai-catalog.json", card),
      probe("/openapi.json", card),
    ]);
    const [oauthAuth, oauthResource] = await Promise.all([
      probe("/.well-known/oauth-authorization-server", card),
      probe("/.well-known/oauth-protected-resource", card),
    ]);
    const [serverCard, nlweb] = await Promise.all([
      probe("/mcp/server-card", card),
      probe("/ask", text, [405]),
    ]);
    let notFound: "404" | "200" | "unverified" = "unverified";
    const missingUrl = new URL("/__agentready_missing_7f3a2c__", home);
    if (policy.allows(missingUrl)) {
      const file = await readMeta(() => get(missingUrl, "text"), []);
      if (file) {
        if (file.status === 404 || file.status === 410) notFound = "404";
        else if (file.status === 200) notFound = "200";
      }
    }
    result.signals.llmsTxt = llms;
    result.signals.promptTxt = prompt;
    result.signals.agentCard = agent;
    result.signals.aiCatalog = aiCatalog;
    result.signals.openapi = openapi;
    result.signals.oauth = oauthAuth === "found" || oauthResource === "found" ? "found"
      : oauthAuth === "absent" && oauthResource === "absent" ? "absent" : "unverified";
    result.signals.serverCard = serverCard;
    result.signals.nlweb = nlweb;
    result.signals.notFoundStatus = notFound;
    // A rel="mcp" link in the HTML is also a discovery signal.
    result.signals.mcp = result.signals.mcp === "found" ? "found" : mcpFile;
    if (llms === "unverified") notes.push("Couldn't read llms.txt this time.");
    if (prompt === "unverified") notes.push("Couldn't read prompt.txt this time.");
    if (agent === "unverified") notes.push("Couldn't check for an agent card this time.");
    if (mcpFile === "unverified") notes.push("Couldn't check for MCP discovery this time.");
    if ([llms, prompt, agent, mcpFile, aiCatalog, openapi, serverCard, nlweb].includes("unverified") ||
        result.signals.oauth === "unverified") result.cacheSeconds = 0;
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
      if (facts.webmcp) result.signals.webmcp = "found";
      else if (result.signals.webmcp === "unverified") result.signals.webmcp = "absent";
      if (facts.mcpLink) result.signals.mcp = "found";
      const linkHeader = file.linkHeader ?? "";
      if (facts.markdownMirror || /\brel\s*=\s*"?alternate"?[^,]*type\s*=\s*"?text\/markdown/i.test(linkHeader) ||
          /\btype\s*=\s*"?text\/markdown"?[^,]*rel\s*=\s*"?alternate/i.test(linkHeader)) {
        result.signals.markdownMirror = "found";
      } else if (result.signals.markdownMirror === "unverified") {
        result.signals.markdownMirror = "absent";
      }
      if (facts.aiCatalogLink || /\brel\s*=\s*"?ai-catalog/i.test(linkHeader)) result.signals.aiCatalogLinked = true;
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
      const chars = readableLength(file.body);
      if (chars < THIN_TEXT) page.thinText = chars;
      if (facts.canonical && !samePage(facts.canonical, url.href)) page.canonicalElsewhere = facts.canonical;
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
    await maps();
    await probes();
    for (let i = 0; i < fixed.length;) {
      const batch = fixed.slice(i, i + batchSize());
      result.pages.push(...await Promise.all(batch.map(url => check(url))));
      i += batch.length;
    }
  } else {
    result.pages.push(await check(new URL(entry.pathname, home), true));
    const needHome = entry.pathname !== "/" && !visited.has(home.href) && !attempted.has(home.href);
    // Metadata first and one at a time, so it cannot be starved or time out behind page reads.
    await maps();
    await probes();
    if (needHome) result.pages.push(await check(home));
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
