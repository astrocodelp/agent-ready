import { readFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ArtifactId, ARTIFACTS, generateAll, planMarkdown } from "./generate.js";
import { publicFetch, type Fetcher } from "./fetcher.js";
import { stellarFirmLinks } from "./listing.js";
import { type NexusConfig, nexusFromEnv, streamChat } from "./nexus.js";
import { type ScanResult, scanWebsite } from "./scan.js";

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
  ["/styles.css", "styles.css"],
  ["/llms.txt", "llms.txt"],
  ["/favicon.svg", "favicon.svg"],
]);

/** A fixed-window limit per client and bucket, in memory. */
export function createLimiter(rules: Record<string, { limit: number; windowMs: number }>) {
  const hits = new Map<string, { count: number; reset: number }>();
  return (bucket: string, client: string, now = Date.now()): boolean => {
    const rule = rules[bucket];
    if (!rule) return true;
    const key = `${bucket}:${client}`;
    const entry = hits.get(key);
    if (!entry || entry.reset <= now) {
      hits.set(key, { count: 1, reset: now + rule.windowMs });
      if (hits.size > 50_000) hits.clear();
      return true;
    }
    entry.count++;
    return entry.count <= rule.limit;
  };
}

export interface AppOptions {
  readonly fetcher?: Fetcher;
  readonly nexus?: NexusConfig | null;
  readonly trustProxy?: boolean;
}

export function createApp(options: AppOptions = {}) {
  const fetcher = options.fetcher ?? publicFetch;
  const nexus = options.nexus === undefined ? nexusFromEnv() : options.nexus;
  const allow = createLimiter({
    scan: { limit: 30, windowMs: 10 * 60_000 },
    generate: { limit: 6, windowMs: 10 * 60_000 },
  });
  const cache = new Map<string, { at: number; scan: ScanResult }>();

  async function scanCached(url: string) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.scan;
    const result = await scanWebsite(url, fetcher);
    if ("error" in result) return result;
    if (cache.size > 500) cache.clear();
    cache.set(url, { at: Date.now(), scan: result });
    return result;
  }

  function client(request: IncomingMessage): string {
    const forwarded = request.headers["x-forwarded-for"];
    if (options.trustProxy && typeof forwarded === "string") {
      return forwarded.split(",")[0]?.trim() || "unknown";
    }
    return request.socket.remoteAddress ?? "unknown";
  }

  function headers(response: ServerResponse) {
    response.setHeader(
      "content-security-policy",
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("referrer-policy", "strict-origin-when-cross-origin");
  }

  function json(response: ServerResponse, status: number, body: unknown) {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  }

  async function body(request: IncomingMessage): Promise<unknown> {
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      size += (chunk as Buffer).length;
      if (size > 8_192) throw new Error("Body too large.");
      chunks.push(chunk as Buffer);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  }

  return async function handle(request: IncomingMessage, response: ServerResponse) {
    headers(response);
    const url = new URL(request.url ?? "/", "http://local");
    try {
      if (request.method === "GET" && STATIC.has(url.pathname)) {
        const file = STATIC.get(url.pathname) as string;
        const content = await readFile(join(PUBLIC, file));
        response.writeHead(200, {
          "content-type": TYPES[extname(file)] ?? "application/octet-stream",
          "cache-control": "public, max-age=300",
        });
        response.end(content);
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
      if (request.method === "GET" && url.pathname === "/api/scan") {
        if (!allow("scan", client(request))) {
          json(response, 429, { error: "Too many scans. Try again in a few minutes." });
          return;
        }
        const target = url.searchParams.get("url") ?? "";
        const result = await scanCached(target);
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
      if (request.method === "POST" && url.pathname === "/api/generate") {
        if (!nexus) {
          json(response, 503, { error: "Set NEXUS_API_KEY to generate files." });
          return;
        }
        if (!allow("generate", client(request))) {
          json(response, 429, { error: "Too many generations. Try again in a few minutes." });
          return;
        }
        const input = (await body(request)) as { url?: unknown; only?: unknown };
        const scan = await scanCached(typeof input.url === "string" ? input.url : "");
        if ("error" in scan) {
          json(response, 422, scan);
          return;
        }
        const ids = ARTIFACTS.map((item) => item.id);
        const only = Array.isArray(input.only)
          ? input.only.filter((id): id is ArtifactId => ids.includes(id as ArtifactId))
          : ids;
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-store",
          connection: "keep-alive",
        });
        const abort = new AbortController();
        response.on("close", () => abort.abort());
        const send = (event: unknown) => {
          if (!response.writableEnded) response.write(`data: ${JSON.stringify(event)}\n\n`);
        };
        const started = Date.now();
        await generateAll(
          scan,
          (messages, opts) =>
            streamChat(nexus, messages, { maxTokens: opts?.maxTokens, signal: abort.signal }),
          send,
          only.length ? only : ids,
        );
        send({ type: "end", totalMs: Date.now() - started });
        response.end();
        return;
      }
      json(response, 404, { error: "Not found." });
    } catch (error) {
      if (!response.headersSent) {
        json(response, 500, {
          error: error instanceof Error ? error.message : "Something went wrong.",
        });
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
