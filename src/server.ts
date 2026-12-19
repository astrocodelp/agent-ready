import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { digest, strictJson } from "./core/card.js";
import { MAX_REVIEW_BODY } from "./attachment-review.js";
import { createReviewGate, REVIEW_HEADER, reviewPolicyFromEnv, type ReviewPolicy } from "./review-authorization.js";
import { websiteUrl } from "./core/website.js";
import { a2aError, isLegacyA2a, planRpc, reviewPageRpc, toLegacyA2a } from "./readiness-agent.js";
import {
  ARTIFACTS,
  type GenerateEvent,
  generateAll,
  parseSelection,
  planMarkdown,
  suggestedArtifacts,
} from "./generate.js";
import { inspectCommerce } from "./commerce.js";
import { readPublicPage } from "./page-read.js";
import { publicFetch, type Fetcher } from "./fetcher.js";
import { stellarFirmLinks } from "./listing.js";
import { type NexusConfig, nexusFromEnv, streamChat } from "./nexus.js";
import { type ScanResult, scanWebsite } from "./scan.js";
import { createSiteScanner, parseSiteRequest, SiteError } from "./site-scan.js";
import { configuredStore, type SiteStore } from "./site-store.js";

const PUBLIC = fileURLToPath(new URL("../public/", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/markdown; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
};
const STATIC = new Map([
  ["/", "index.html"],
  ["/app.js", "app.js"],
  ["/site-scan.js", "site-scan.js"],
  ["/request", "request/index.html"],
  ["/request/", "request/index.html"],
  ["/service-terms", "service-terms/index.html"],
  ["/service-terms/", "service-terms/index.html"],
  ["/buyer.js", "buyer.js"],
  ["/offers.js", "offers.js"],
  ["/merchant", "merchant/index.html"],
  ["/merchant/", "merchant/index.html"],
  ["/merchant/index.html", "merchant/index.html"],
  ["/merchant/shop.css", "merchant/shop.css"],
  ["/merchant/shop.js", "merchant/shop.js"],
  ["/review-core.js", "review-core.js"],
  ["/engineer-handoff.js", "engineer-handoff.js"],
  ["/styles.css", "styles.css"],
  ["/llms.txt", "llms.txt"],
  ["/favicon.svg", "favicon.svg"],
  ["/workshop", "workshop/index.html"],
  ["/workshop/", "workshop/index.html"],
  ["/workshop/index.html", "workshop/index.html"],
  ["/workshop/core.js", "workshop/core.js"],
  ["/workshop/workshop.js", "workshop/workshop.js"],
  ["/workshop/workshop.css", "workshop/workshop.css"],
  ["/workshop/LICENSE.txt", "workshop/LICENSE.txt"],
  ["/.well-known/agent-card.json", ".well-known/agent-card.json"],
  ["/.well-known/ai-catalog.json", ".well-known/ai-catalog.json"],
]);

/** Drop the oldest entries until the map is back at its cap. */
function trim<K, V>(map: Map<K, V>, cap: number) {
  for (const key of map.keys()) {
    if (map.size <= cap) break;
    map.delete(key);
  }
}

/** A fixed-window limit per client and bucket, in memory. */
export function createLimiter(rules: Record<string, { limit: number; windowMs: number }>) {
  const hits = new Map<string, { count: number; reset: number }>();
  return (bucket: string, client: string, now = Date.now()): boolean => {
    const rule = rules[bucket];
    if (!rule) return true;
    if (rule.limit <= 0) return false;
    const key = `${bucket}:${client}`;
    const entry = hits.get(key);
    if (!entry || entry.reset <= now) {
      // Re-inserting puts the window at the end, so eviction stays oldest-first.
      hits.delete(key);
      hits.set(key, { count: 1, reset: now + rule.windowMs });
      if (hits.size > 50_000) {
        // Over the cap: forget expired windows first, then the oldest entries.
        for (const [oldKey, old] of hits) {
          if (old.reset <= now) hits.delete(oldKey);
        }
        trim(hits, 50_000);
      }
      return true;
    }
    entry.count++;
    return entry.count <= rule.limit;
  };
}

/** Merge consecutive deltas of one artifact so a cached replay stays small. */
function compact(events: readonly unknown[]): unknown[] {
  const replay: unknown[] = [];
  for (const event of events) {
    const next = event as { type?: string; artifact?: string; text?: string };
    const last = replay.at(-1) as { type?: string; artifact?: string; text?: string } | undefined;
    if (next.type === "delta" && last?.type === "delta" && last.artifact === next.artifact) {
      replay[replay.length - 1] = { ...next, text: `${last.text ?? ""}${next.text ?? ""}` };
      continue;
    }
    replay.push(event);
  }
  return replay;
}

export interface AppOptions {
  readonly fetcher?: Fetcher;
  readonly siteStore?: SiteStore | null;
  readonly nexus?: NexusConfig | null;
  readonly reviewPolicy?: ReviewPolicy | null;
  readonly trustProxy?: boolean;
  /** Generations allowed per hour and per day across all visitors. */
  readonly budget?: { readonly hourly: number; readonly daily: number };
}

/**
 * Draft generation has its own limits. Site ranking uses a separate shared
 * budget in site-scan.ts. Drafts have per-visitor limits, a shared ceiling, a
 * cap on how many run at once, and a six-hour cache for checked drafts from
 * identical public evidence. The counts live in memory, so each running instance
 * keeps its own; the hard stop is the spending limit on the Nexus account.
 */
export const LIMITS = {
  scanPerClient: { limit: 20, windowMs: 10 * 60_000 },
  generatePerClient: { limit: 3, windowMs: 60 * 60_000 },
  concurrent: 4,
  resultCacheMs: 6 * 60 * 60_000,
} as const;

function envNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

export function budgetFromEnv() {
  return {
    hourly: envNumber("GENERATE_HOURLY_LIMIT", 30),
    daily: envNumber("GENERATE_DAILY_LIMIT", 150),
  };
}

export function createApp(options: AppOptions = {}) {
  const fetcher = options.fetcher ?? publicFetch;
  const nexus = options.nexus === undefined ? nexusFromEnv() : options.nexus;
  const siteScan = createSiteScanner({
    fetcher, nexus, store: options.siteStore === undefined ? configuredStore() : options.siteStore,
    dailyReviews: Math.min(150, Math.floor(envNumber("SITE_NEXUS_DAILY_LIMIT", 150))),
  });
  let activeSites = 0;
  const verifyRelease = createReviewGate(options.reviewPolicy === undefined ? reviewPolicyFromEnv() : options.reviewPolicy);
  const allow = createLimiter({
    scan: LIMITS.scanPerClient,
    generate: LIMITS.generatePerClient,
    a2a: LIMITS.scanPerClient,
  });
  const budget = options.budget ?? budgetFromEnv();
  const everyone = createLimiter({
    hour: { limit: budget.hourly, windowMs: 60 * 60_000 },
    day: { limit: budget.daily, windowMs: 24 * 60 * 60_000 },
  });
  let running = 0;
  const generated = new Map<string, { at: number; events: unknown[] }>();
  const cache = new Map<string, { at: number; scan: ScanResult }>();

  async function scanCached(url: string, refresh = false) {
    let key: string;
    try {
      key = websiteUrl(url).href;
    } catch {
      return { error: "Enter a public HTTPS page without credentials, a query or a fragment." };
    }
    const hit = cache.get(key);
    if (!refresh && hit && Date.now() - hit.at < 10 * 60_000) return hit.scan;
    const result = await scanWebsite(key, fetcher);
    cache.delete(key);
    if ("error" in result || !result.cacheable) return result;
    cache.set(key, { at: Date.now(), scan: result });
    trim(cache, 500);
    return result;
  }

  function client(request: IncomingMessage): string {
    if (options.trustProxy) {
      const real = request.headers["x-real-ip"];
      if (typeof real === "string" && real.trim()) return real.trim();
      const forwarded = request.headers["x-forwarded-for"];
      if (typeof forwarded === "string") return forwarded.split(",")[0]?.trim() || "unknown";
    }
    return request.socket.remoteAddress ?? "unknown";
  }

  function headers(response: ServerResponse) {
    response.setHeader(
      "content-security-policy",
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self' https://api.github.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("referrer-policy", "strict-origin-when-cross-origin");
  }

  function json(response: ServerResponse, status: number, body: unknown) {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  }

  function allowScan(request: IncomingMessage, response: ServerResponse) {
    if (allow("scan", client(request))) return true;
    json(response, 429, { error: "Too many scans. Try again in a few minutes." });
    return false;
  }

  async function readBytes(request: IncomingMessage, limit: number) {
    if (Number(request.headers["content-length"]) > limit) throw new Error("Body too large.");
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      size += (chunk as Buffer).length;
      if (size > limit) throw new Error("Body too large.");
      chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks);
  }

  async function body(request: IncomingMessage): Promise<unknown> {
    return JSON.parse((await readBytes(request, 8_192)).toString("utf8") || "{}");
  }

  return async function handle(request: IncomingMessage, response: ServerResponse) {
    headers(response);
    const url = new URL(request.url ?? "/", "http://local");
    try {
      const receipt = request.headers[REVIEW_HEADER];
      if (receipt !== undefined && url.pathname !== "/api/a2a") {
        response.setHeader("cache-control", "no-store");
        json(response, 403, { error: "Private review releases are valid only at /api/a2a." });
        return;
      }
      if (request.method === "GET" && STATIC.has(url.pathname)) {
        const file = STATIC.get(url.pathname) as string;
        const content = await readFile(join(PUBLIC, file));
        response.writeHead(200, {
          "content-type": TYPES[extname(file)] ?? "application/octet-stream",
          // HTML and browser modules have stable names. Revalidate them together.
          "cache-control": "no-cache",
        });
        response.end(content);
        return;
      }
      if (url.pathname === "/api/a2a") {
        response.setHeader("cache-control", "no-store");
        if (receipt === undefined) response.setHeader("access-control-allow-origin", "*");
        if (request.method === "OPTIONS") {
          response.writeHead(204, {
            "access-control-allow-methods": "POST, OPTIONS",
            "access-control-allow-headers": "Content-Type, A2A-Version",
          });
          response.end();
          return;
        }
        if (request.method !== "POST") { json(response, 405, { error: "Use POST." }); return; }
        if (request.headers["content-type"]?.split(";")[0]?.trim() !== "application/json") {
          json(response, 415, { error: "Use application/json." }); return;
        }
        if (!allow("a2a", client(request))) {
          json(response, 429, { error: "Try again later." }); return;
        }
        // A private request can never fall back to URL scanning or use an unsigned permission flag.
        const denied = () => json(response, 403, a2aError(null, -32602, "A verified, unexpired NDA release for this exact review is required."));
        const authorize = receipt === undefined ? null : verifyRelease(receipt);
        if (receipt !== undefined && !authorize) { denied(); return; }
        let input: unknown;
        let verifiedMessageId: string | undefined;
        try {
          const bytes = await readBytes(request, authorize ? MAX_REVIEW_BODY : 8_192);
          if (authorize) {
            const id = authorize(bytes);
            if (!id) { denied(); return; }
            verifiedMessageId = id;
          }
          input = strictJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
        }
        catch { json(response, 400, a2aError(null, -32700, "Invalid or oversized JSON.")); return; }
        const version = request.headers["a2a-version"];
        const reply = isLegacyA2a(version) ? toLegacyA2a : <T>(value: T) => value;
        const plan = planRpc(input, version, randomUUID, verifiedMessageId);
        if ("scanUrl" in plan) {
          if (!allowScan(request, response)) return;
          json(response, 200, reply(await reviewPageRpc(plan, fetcher, randomUUID)));
        } else {
          json(response, 200, reply(plan));
        }
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/example") {
        // Use the packaged merchant fixture, including in protected previews. No network or user-supplied path.
        const page = "https://agent-ready-phi-one.vercel.app/merchant/";
        const original = await readFile(join(PUBLIC, "merchant/index.html"), "utf8");
        const html = url.searchParams.get("scenario") === "increase"
          ? original.replace('"price": "180.00"', '"price": "210.00"').replace("AED 180<", "AED 210<")
          : original;
        json(response, 200, { url: page, commerce: inspectCommerce(html, page) });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/status") {
        json(response, 200, {
          nexus: !!nexus,
          model: nexus?.model ?? null,
          artifacts: ARTIFACTS,
        });
        return;
      }
      if (url.pathname === "/api/site-scan") {
        response.setHeader("cache-control", "no-store");
        if (request.method !== "POST") { json(response, 405, { error: "Use POST." }); return; }
        if (request.headers["content-type"]?.split(";")[0]?.trim() !== "application/json") {
          json(response, 415, { error: "Use application/json." }); return;
        }
        if (!allowScan(request, response)) return;
        let input: ReturnType<typeof parseSiteRequest>;
        try {
          input = parseSiteRequest(strictJson((await readBytes(request, 4096)).toString("utf8")));
        } catch (error) {
          if (error instanceof SiteError) json(response, error.status, { error: error.message });
          else json(response, 400, { error: "Invalid or oversized JSON." });
          return;
        }
        if (activeSites >= 4) { json(response, 429, { error: "The website checker is busy. Try again shortly." }); return; }
        const streaming = request.headers.accept?.includes("application/x-ndjson");
        const abort = new AbortController();
        response.once("close", () => abort.abort());
        const send = (payload: object) => {
          if (response.destroyed || response.writableEnded) return;
          if (!response.headersSent) response.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8" });
          response.write(JSON.stringify(payload) + "\n");
        };
        activeSites++;
        try {
          const report = await siteScan(input, client(request), abort.signal, streaming
            ? (checked, total) => send({ type: "progress", checked, total }) : undefined);
          if (streaming) { send({ type: "result", report }); response.end(); }
          else json(response, 200, report);
        } catch (error) {
          if (abort.signal.aborted) return;
          const detail = error instanceof SiteError ? error : new SiteError(503, "Please try again later.");
          if (response.headersSent) { send({ type: "error", error: detail.message }); response.end(); }
          else json(response, detail.status, { error: detail.message });
        } finally { activeSites--; }
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/scan") {
        response.setHeader("cache-control", "no-store");
        if (!allowScan(request, response)) return;
        const target = url.searchParams.get("url") ?? "";
        const result = await scanCached(target, url.searchParams.get("refresh") === "1");
        if ("error" in result) {
          json(response, 422, result);
          return;
        }
        json(response, 200, {
          scan: result,
          plan: planMarkdown(result),
          links: stellarFirmLinks(
            result.origin,
            result.site.agentCardValid ? (result.site.agentCard?.url ?? null) : null,
          ),
        });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/page") {
        response.setHeader("cache-control", "no-store");
        if (!allowScan(request, response)) return;
        const abort = new AbortController();
        response.once("close", () => abort.abort());
        const page = await readPublicPage(url.searchParams.get("url") ?? "", fetcher, { signal: abort.signal });
        if ("error" in page) json(response, 422, page);
        else json(response, 200, page);
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/generate") {
        if (!nexus) {
          json(response, 503, { error: "Set NEXUS_API_KEY to generate files." });
          return;
        }
        const input = (await body(request)) as {
          url?: unknown;
          only?: unknown;
          evidenceHash?: unknown;
        } | null;
        const requested = input?.only === undefined ? undefined : parseSelection(input.only);
        if (requested === null) {
          json(response, 400, { error: "Choose at least one supported draft." });
          return;
        }
        if (!allowScan(request, response)) return;
        // For a reviewed scan, check for changes before sending page text to the model.
        const scan = await scanCached(
          typeof input?.url === "string" ? input.url : "",
          input?.evidenceHash !== undefined,
        );
        if ("error" in scan) {
          json(response, 422, scan);
          return;
        }
        if (input?.evidenceHash !== undefined && input.evidenceHash !== scan.evidenceHash) {
          json(response, 409, { error: "The page changed after your scan. Scan it again to review the latest evidence." });
          return;
        }
        if (scan.generationBlocked) {
          json(response, 422, { error: scan.generationBlocked });
          return;
        }
        const only = requested ?? suggestedArtifacts(scan);
        if (!only.length) {
          json(response, 400, { error: "No missing drafts. Choose a specific file to review." });
          return;
        }
        if (only.includes("agent-card") && scan.site.agentCardValid) {
          json(response, 409, { error: "The site already has a valid card. Keep its declared interfaces and access controls." });
          return;
        }
        // Process-local cache. Each deployment starts fresh when prompts change.
        const cacheKey = digest({
          page: scan.url,
          evidence: scan.evidenceHash,
          only: [...only].sort(),
          model: nexus.model ?? "auto",
        });
        const cached = scan.cacheable ? generated.get(cacheKey) : undefined;
        const sse = () =>
          response.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-store",
            connection: "keep-alive",
          });
        // Replay matching drafts without using generation quota.
        if (cached && Date.now() - cached.at < LIMITS.resultCacheMs) {
          sse();
          for (const event of cached.events) response.write(`data: ${JSON.stringify(event)}\n\n`);
          response.end();
          return;
        }
        if (!allow("generate", client(request))) {
          json(response, 429, {
            error: "You have generated files 3 times this hour. Try again later, or download the plan.",
          });
          return;
        }
        if (running >= LIMITS.concurrent || !everyone("hour", "all") || !everyone("day", "all")) {
          json(response, 429, {
            error: "Agent Ready is busy right now. Try again later, or download the plan.",
          });
          return;
        }
        running++;
        response.on("close", () => {
          running = Math.max(0, running - 1);
        });
        sse();
        const abort = new AbortController();
        response.on("close", () => abort.abort());
        const events: unknown[] = [];
        let failed = false;
        const send = (event: GenerateEvent | { type: "end"; totalMs: number }) => {
          events.push(event);
          if (event.type === "error" || (event.type === "file" && !event.ok)) failed = true;
          if (!response.writableEnded) response.write(`data: ${JSON.stringify(event)}\n\n`);
        };
        const started = Date.now();
        await generateAll(
          scan,
          (messages, opts) =>
            streamChat(nexus, messages, { maxTokens: opts?.maxTokens, signal: abort.signal }),
          send,
          only,
        );
        send({ type: "end", totalMs: Date.now() - started });
        if (scan.cacheable && !failed && !abort.signal.aborted) {
          generated.delete(cacheKey);
          generated.set(cacheKey, { at: Date.now(), events: compact(events) });
          trim(generated, 200);
        }
        response.end();
        return;
      }
      json(response, 404, { error: "Not found." });
    } catch (error) {
      console.error(error);
      if (!response.headersSent) {
        json(response, 500, { error: "Something went wrong. Try again in a moment." });
      } else {
        response.end();
      }
    }
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const port = Number(process.env.PORT ?? 8787);
  const app = createApp({ trustProxy: process.env.TRUST_PROXY === "1" });
  createServer((request, response) => void app(request, response)).listen(port, () => {
    const nexus = nexusFromEnv();
    console.log(
      `Agent Ready on http://localhost:${port} (Nexus ${nexus ? `on, model ${nexus.model}` : "off: set NEXUS_API_KEY"})`,
    );
  });
}
