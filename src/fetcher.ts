import { lookup as dnsLookup } from "node:dns";
import { BlockList, isIP } from "node:net";
import { Agent } from "undici";

/**
 * Public-only HTTPS fetching. Every connection resolves its host and refuses
 * private, loopback, link-local and reserved addresses at connect time, so a
 * DNS answer cannot change between the check and the request. Redirects are
 * returned to the caller, never followed here.
 */

const blocked = new BlockList();
const blocked6 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(net, bits, "ipv4");
}
for (const [net, bits] of [
  ["::", 128],
  ["::1", 128],
  ["::ffff:0:0", 96],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001::", 32],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked6.addSubnet(net, bits, "ipv6");
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/iu.exec(address);
    if (mapped?.[1]) return isPublicAddress(mapped[1]);
    return !blocked6.check(address, "ipv6");
  }
  return false;
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | { address: string; family: number }[],
  family?: number,
) => void;

/** A `dns.lookup` that only ever hands out public addresses. */
export function publicLookup(
  hostname: string,
  options: { all?: boolean },
  callback: LookupCallback,
): void {
  dnsLookup(hostname, { all: true }, (error, addresses) => {
    if (error) return callback(error, []);
    const usable = addresses.filter(({ address }) => isPublicAddress(address));
    if (!usable.length || usable.length !== addresses.length) {
      const refused = new Error(
        "The site resolves to a private address.",
      ) as NodeJS.ErrnoException;
      refused.code = "EPRIVATE";
      return callback(refused, []);
    }
    if (options.all) return callback(null, usable);
    const first = usable[0] as { address: string; family: number };
    callback(null, first.address, first.family);
  });
}

const dispatcher = new Agent({
  connect: { lookup: publicLookup as never, timeout: 5_000 },
  headersTimeout: 8_000,
  bodyTimeout: 8_000,
});

export interface FetchResult {
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
  /** Absolute target of a 3xx answer. */
  readonly redirect?: string;
  readonly privateResponse: boolean;
}

export type Fetcher = (
  url: URL,
  options?: { accept?: string; maxBytes?: number },
) => Promise<FetchResult>;

export const USER_AGENT =
  "AgentReady/0.1 (+https://github.com/astrocodelp/agent-ready; AI readiness checker)";

/** The network fetcher used in production. Tests inject their own. */
export const publicFetch: Fetcher = async (url, options = {}) => {
  if (url.protocol !== "https:") throw new Error("Only HTTPS is fetched.");
  const maxBytes = options.maxBytes ?? 1_000_000;
  const response = await fetch(url, {
    redirect: "manual",
    headers: {
      accept: options.accept ?? "text/html,*/*;q=0.5",
      "user-agent": USER_AGENT,
    },
    signal: AbortSignal.timeout(10_000),
    // @ts-expect-error undici dispatcher is accepted by Node's fetch.
    dispatcher,
  });
  const location = response.headers.get("location");
  const cacheControl = response.headers.get("cache-control") ?? "";
  const privateResponse =
    /\b(?:private|no-store)\b/iu.test(cacheControl) ||
    response.headers.has("set-cookie");
  if (response.status >= 300 && response.status < 400 && location) {
    await response.body?.cancel();
    return {
      status: response.status,
      contentType: "",
      body: "",
      redirect: new URL(location, url).href,
      privateResponse,
    };
  }
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  return {
    status: response.status,
    contentType: response.headers.get("content-type") ?? "",
    body: Buffer.concat(chunks).toString("utf8"),
    privateResponse,
  };
};
