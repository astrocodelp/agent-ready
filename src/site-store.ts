import { Redis } from "@upstash/redis";

export type Quota = { key: string; seconds: number; limit: number; units: number };

export interface SiteStore {
  get<T>(key: string): Promise<T | null>;
  put(key: string, value: unknown, seconds: number, onlyIfAbsent?: boolean): Promise<boolean>;
  release(key: string, owner: string): Promise<void>;
  reserve(quotas: Quota[], stopKey?: string): Promise<boolean>;
}

// All counters must pass before any is advanced. Never release a reservation
// on a timeout or transport error, as the provider may already have billed it.
const RESERVE = `
  if ARGV[1] == "1" and redis.call("exists", KEYS[#KEYS]) == 1 then return 0 end
  local n = #KEYS - tonumber(ARGV[1])
  for i = 1,n do
    local current = tonumber(redis.call("get", KEYS[i]) or "0")
    if current + tonumber(ARGV[3*i]) > tonumber(ARGV[3*i-1]) then return 0 end
  end
  for i = 1,n do
    local value = redis.call("incrby", KEYS[i], ARGV[3*i])
    if value == tonumber(ARGV[3*i]) then redis.call("expire", KEYS[i], ARGV[3*i+1]) end
  end
  return 1
`;

export function redisStore(redis: Redis): SiteStore {
  return {
    get: key => redis.get(key),
    async put(key, value, seconds, onlyIfAbsent) {
      return (await redis.set(key, value, onlyIfAbsent ? { ex: seconds, nx: true } : { ex: seconds })) === "OK";
    },
    async release(key, owner) {
      await redis.eval(
        'if redis.call("get",KEYS[1]) == ARGV[1] then return redis.call("del",KEYS[1]) end return 0',
        [key], [owner],
      );
    },
    async reserve(quotas, stopKey) {
      const keys = quotas.map(q => q.key);
      if (stopKey) keys.push(stopKey);
      const args = [Number(!!stopKey), ...quotas.flatMap(q => [q.limit, q.units, q.seconds])];
      return await redis.eval(RESERVE, keys, args) === 1;
    },
  };
}

/** For local development and tests. Production requires a shared quota store. */
export function memoryStore(now = Date.now): SiteStore {
  const values = new Map<string, { value: unknown; end: number }>();
  function read(key: string) {
    const item = values.get(key);
    if (item && item.end > now()) return item;
    values.delete(key);
    return null;
  }
  function write(key: string, value: unknown, end: number) {
    if (values.size >= 3000) {
      for (const [k,v] of values) if (v.end <= now()) values.delete(k);
      if (values.size >= 3000 && !values.has(key)) throw Error("Local site cache is full.");
    }
    values.set(key, { value, end });
  }
  return {
    async get<T>(key: string) { return (read(key)?.value ?? null) as T | null; },
    async put(key, value, seconds, onlyIfAbsent) {
      if (onlyIfAbsent && read(key)) return false;
      write(key, value, now() + seconds * 1000);
      return true;
    },
    async release(key, owner) {
      if (read(key)?.value === owner) values.delete(key);
    },
    async reserve(quotas, stopKey) {
      if (stopKey && read(stopKey)) return false;
      const items = quotas.map(q => {
        const old = read(q.key);
        return { ...q, end: old?.end ?? now() + q.seconds * 1000, total: Number(old?.value ?? 0) + q.units };
      });
      if (items.some(q => q.total > q.limit)) return false;
      for (const q of items) write(q.key, q.total, q.end);
      return true;
    },
  };
}

export function configuredStore(env = process.env): SiteStore | null {
  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    return redisStore(new Redis({
      url, token, retry: false, signal: () => AbortSignal.timeout(1800),
      enableAutoPipelining: false, enableTelemetry: false,
    }));
  }
  if (env.VERCEL_ENV === "preview") return memoryStore();
  return env.VERCEL_ENV === "production" || env.NODE_ENV === "production" ? null : memoryStore();
}
