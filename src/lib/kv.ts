/**
 * Durable key-value store for domain data (bookings, tables, config).
 * Redis when REDIS_URL is set; otherwise an isolated in-memory map that is
 * reset on each buildBot() so dialog specs never leak state across runs.
 *
 * No keyspace scans — callers keep explicit index records.
 */

export interface KvAdapter {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  del(key: string): Promise<void>;
}

function memoryAdapter(): KvAdapter {
  const map = new Map<string, string>();
  return {
    async get<T>(key: string): Promise<T | undefined> {
      const raw = map.get(key);
      if (raw === undefined) return undefined;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return undefined;
      }
    },
    async set<T>(key: string, value: T): Promise<void> {
      map.set(key, JSON.stringify(value));
    },
    async del(key: string): Promise<void> {
      map.delete(key);
    },
  };
}

function redisAdapter(url: string): KvAdapter {
  // Dynamic import path matches toolkit Redis: Workers must not static-import ioredis.
  let clientPromise: Promise<{
    get(k: string): Promise<string | null>;
    set(k: string, v: string): Promise<unknown>;
    del(k: string): Promise<unknown>;
  }> | null = null;

  const getClient = () =>
    (clientPromise ??= (async () => {
      const { createRequire } = await import("node:module");
      const require = createRequire(import.meta.url);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ioredis: any = require("ioredis");
      const Redis = ioredis.default ?? ioredis.Redis ?? ioredis;
      return new Redis(url, { maxRetriesPerRequest: null, lazyConnect: false });
    })());

  const prefix = "tablebooker:data:";
  return {
    async get<T>(key: string): Promise<T | undefined> {
      const raw = await (await getClient()).get(prefix + key);
      if (raw == null) return undefined;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return undefined;
      }
    },
    async set<T>(key: string, value: T): Promise<void> {
      await (await getClient()).set(prefix + key, JSON.stringify(value));
    },
    async del(key: string): Promise<void> {
      await (await getClient()).del(prefix + key);
    },
  };
}

let adapter: KvAdapter = memoryAdapter();
let usingRedis = false;

/** Resolve (or re-resolve) the adapter. Call from buildBot for test isolation. */
export function initKv(): void {
  const url =
    typeof process !== "undefined" && process.env.REDIS_URL
      ? process.env.REDIS_URL
      : undefined;
  if (url) {
    if (!usingRedis) {
      adapter = redisAdapter(url);
      usingRedis = true;
    }
    return;
  }
  // Fresh memory map per bot build — isolates dialog specs.
  adapter = memoryAdapter();
  usingRedis = false;
}

export function kv(): KvAdapter {
  return adapter;
}

/** Test helper: swap in a fresh memory store. */
export function resetKv(): void {
  adapter = memoryAdapter();
  usingRedis = false;
}
