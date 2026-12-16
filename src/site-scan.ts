import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { digest } from "./core/card.js";
import type { Fetcher } from "./fetcher.js";
import type { NexusConfig } from "./nexus.js";
import { crawlSite, normalizeSiteUrl, PAGE_LIMIT } from "./site-crawl.js";
import { analyzeSite, type SiteFinding, type SitePage } from "./site-evidence.js";
import { canReview, MODEL_RESERVATION, prioritize, reviewSite, REVIEW_VERSION, STOP_NEXUS } from "./site-nexus.js";
import type { SiteStore } from "./site-store.js";

interface Sample {
  urls: string[];
  expires: number;
  more: number;
}

export interface SiteReport {
  checkedAt: string;
  cached: boolean;
  more: number;
  pages: SitePage[];
  findings: SiteFinding[];
  analysis: "rules" | "nexus" | "fallback";
  analysisCached: boolean;
}

export class SiteError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function parseSiteRequest(body: unknown) {
  const request = body as { url?: unknown; nexus?: unknown };
  if (!request || typeof request.url !== "string" || request.url.length > 1024
      || (request.nexus !== undefined && typeof request.nexus !== "boolean")
      || Object.keys(request).some(k => k !== "url" && k !== "nexus")) {
    throw new SiteError(400, "Send a public URL and an optional Nexus preference only.");
  }
  try {
    return { url: normalizeSiteUrl(request.url), nexus: request.nexus === true };
  } catch {
    throw new SiteError(422, "Enter a public HTTPS page without private details, credentials or query parameters.");
  }
}

export interface SiteOptions {
  store: SiteStore | null;
  nexus: NexusConfig | null;
  fetcher: Fetcher;
  dailyReviews: number;
}

const DAY = 86_400;
const PREFIX = "site:v1:";
const busy = () => new SiteError(429, "Too many website checks. Try again in a few minutes.");
const offline = () => new SiteError(503, "Website checks are temporarily unavailable. Please try again in a few minutes.");
function log(fields: object) {
  if (process.env.VERCEL_ENV === "production") console.info("site-scan", JSON.stringify(fields));
}

export function createSiteScanner({ store, nexus, fetcher, dailyReviews }: SiteOptions) {
  return async function scan(
    input: ReturnType<typeof parseSiteRequest>, client: string, cancelled: AbortSignal,
    onProgress?: (checked: number, total: number) => void,
  ): Promise<SiteReport> {
    if (!store) throw offline();
    const started = Date.now();
    const signal = AbortSignal.any([cancelled, AbortSignal.timeout(40_000)]);
    const id = randomUUID();
    const host = digest(new URL(input.url).hostname.replace(/^www\./, ""));
    const base = PREFIX + digest(new URL(input.url).origin);
    const quota = PREFIX + "domain:" + host;
    const visitor = digest(client);
    const lock = base + ":lock";
    const sampleKey = base + ":sample:v2";
    const mode = input.nexus ? REVIEW_VERSION : "rules";
    const reportKey = (sample: Sample) => base + ":report:" + mode + ":" + digest([sample.urls, sample.expires]);
    let acquired = false;
    try {
      if (!await store.reserve([
        { key: PREFIX + "user:" + visitor, limit: 12, units: 1, seconds: 600 },
        { key: PREFIX + "requests", limit: 3000, units: 1, seconds: 3600 },
      ])) throw busy();
      // One crawler per domain across all instances, even when two visitors
      // choose different analysis settings. Waiters may read a completed job.
      let sample: Sample | null = null;
      for (let attempt = 0; attempt < 14; attempt++) {
        signal.throwIfAborted();
        sample = await store.get<Sample>(sampleKey);
        if (sample && sample.expires <= Date.now()) sample = null;
        if (sample) {
          const hit = await store.get<SiteReport>(reportKey(sample));
          if (hit) {
            log({ id, cached: true, ms: Date.now() - started });
            return { ...hit, cached: true };
          }
        }
        if (acquired) break;
        acquired = await store.put(lock, id, 55, true);
        if (!acquired) await sleep(Math.min(250 * (attempt + 1), 2000), undefined, { signal });
        // After taking the lock read again in case another instance just finished.
        if (attempt === 13) throw new SiteError(409, "A scan is running for this site. Please try again shortly.");
      }
      if (!acquired) throw offline();
      if (!await store.reserve([
        { key: quota + ":runs", limit: 6, units: 1, seconds: 600 },
        { key: PREFIX + "runs", limit: 300, units: 1, seconds: 3600 },
      ])) throw busy();
      signal.throwIfAborted();
      const collectedAt = Date.now();
      const crawl = await crawlSite(input.url, { selection: sample?.urls, fetcher, signal, onProgress });
      cancelled.throwIfAborted();
      const { pages, findings, evidenceHash } = analyzeSite(crawl.pages, Math.min(started + 38_000, Date.now() + 8000));
      const checked = pages.filter(p => p.status === "checked");
      const complete = checked.length > 0 && checked.length === crawl.pages.length && !signal.aborted;
      const publicSample = !!sample || crawl.entryIsPublic;
      if (!sample && checked.length) {
        const urls = crawl.attemptedSelection;
        // Do not freeze an undersized selection when there are still candidates.
        if (urls.length && (crawl.more === 0 || urls.length === PAGE_LIMIT)) {
          sample = { urls, expires: Date.now() + DAY * 1000, more: crawl.more };
          if (!await store.put(sampleKey, sample, DAY, true)) throw offline();
        }
      }
      const share = !!sample && publicSample && complete;
      const report: SiteReport = {
        cached: false, checkedAt: new Date(collectedAt).toISOString(),
        more: Math.max(crawl.more, sample?.more ?? 0), pages, findings,
        analysis: input.nexus && findings.length ? "fallback" : "rules", analysisCached: false,
      };
      if (input.nexus && findings.length && canReview(nexus) && !signal.aborted) {
        const key = base + ":review:" + REVIEW_VERSION + ":auto:" + evidenceHash;
        try {
          let order = share ? await store.get<string[]>(key) : null;
          if (order) report.analysisCached = true;
          else if (await store.reserve([
            { key: PREFIX + "review:" + id, units: MODEL_RESERVATION, limit: MODEL_RESERVATION, seconds: DAY },
            { key: PREFIX + "credits", units: MODEL_RESERVATION, limit: MODEL_RESERVATION * dailyReviews, seconds: DAY },
            { key: PREFIX + "reviews:" + visitor, units: 1, limit: 5, seconds: 3600 },
            { key: quota + ":reviews", units: 1, limit: 4, seconds: 3600 },
          ], STOP_NEXUS)) {
            const review = await reviewSite(nexus, findings, AbortSignal.any([signal, AbortSignal.timeout(9500)]));
            log({ id, reserved: MODEL_RESERVATION, usage: review.usage, paused: review.paused });
            if (review.paused) {
              await store.put(STOP_NEXUS, true, DAY * 30);
              console.error("Site analysis stopped because provider usage exceeded a reservation.");
            }
            order = review.order;
            if (order && share) await store.put(key, order, 6 * 3600);
          }
          if (order) {
            report.findings = prioritize(findings, order);
            report.analysis = "nexus";
          }
        } catch { /* No retry. Always preserve verified results on a reviewer outage. */ }
      }
      const seconds = Math.floor((Math.min(collectedAt + crawl.cacheSeconds * 1000, sample?.expires ?? 0) - Date.now()) / 1000);
      if (share && sample && seconds > 0 && report.analysis !== "fallback") {
        await store.put(reportKey(sample), report, seconds).catch(() => false);
      }
      log({ id, cached: false, checked: checked.length, requests: crawl.requests, bytes: crawl.bytes,
        analysis: report.analysis, analysisCached: report.analysisCached, ms: Date.now() - started });
      return report;
    } catch (error) {
      if (error instanceof SiteError) throw error;
      if (signal.aborted) throw new SiteError(504, "The website check timed out. Please try again in a few minutes.");
      throw offline();
    } finally {
      if (acquired) await store.release(lock, id).catch(() => {});
    }
  };
}
