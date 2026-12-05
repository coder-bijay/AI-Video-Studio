import type { NextFunction, Request, Response } from 'express';

/** Counts hits per key in fixed windows. */
export interface HitStore {
  hit(key: string, windowMs: number): Promise<{ count: number; resetInMs: number }>;
}

/** One API instance: counts kept in memory. */
export function memoryHitStore(now: () => number = Date.now): HitStore {
  const hits = new Map<string, { count: number; reset: number }>();
  return {
    async hit(key, windowMs) {
      const t = now();
      const h = hits.get(key);
      if (!h || h.reset < t) {
        if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < t) hits.delete(k);
        hits.set(key, { count: 1, reset: t + windowMs });
        return { count: 1, resetInMs: windowMs };
      }
      h.count++;
      return { count: h.count, resetInMs: h.reset - t };
    },
  };
}

/** The Redis commands the shared store needs (ioredis fits). */
export interface RedisLike {
  multi(): {
    incr(key: string): unknown;
    pexpire(key: string, ms: number, mode: 'NX'): unknown;
    pttl(key: string): unknown;
    exec(): Promise<[Error | null, unknown][] | null>;
  };
}

/** Several API instances: counts shared in Redis, so the limits hold across all of them. */
export function redisHitStore(redis: RedisLike, prefix = 'ratelimit'): HitStore {
  return {
    async hit(key, windowMs) {
      const k = `${prefix}:${key}`;
      const m = redis.multi();
      m.incr(k);
      m.pexpire(k, windowMs, 'NX');
      m.pttl(k);
      const out = await m.exec();
      const count = Number(out?.[0]?.[1]);
      const ttl = Number(out?.[2]?.[1]);
      if (!Number.isFinite(count)) throw new Error('rate limit store gave no count');
      return { count, resetInMs: Number.isFinite(ttl) && ttl > 0 ? ttl : windowMs };
    },
  };
}

let defaultStore: HitStore = memoryHitStore();
let defaultOnError: ((e: Error) => void) | undefined;
/** Set once at start-up (RATE_LIMIT_STORE=redis); limiters made before or after use it. */
export function useHitStore(store: HitStore, onError?: (e: Error) => void) {
  defaultStore = store;
  defaultOnError = onError;
}

/**
 * Fixed-window rate limiter per client IP + route group. A store failure lets the request
 * through (and is reported) rather than taking the API down.
 */
export function rateLimit(opts: { windowMs: number; max: number; prefix: string; store?: HitStore; onStoreError?: (e: Error) => void }) {
  return (req: Request, res: Response, next: NextFunction) => {
    const store = opts.store ?? defaultStore;
    store
      .hit(`${opts.prefix}:${req.ip}`, opts.windowMs)
      .then(({ count, resetInMs }) => {
        if (count > opts.max) {
          res.setHeader('Retry-After', Math.ceil(resetInMs / 1000));
          res.status(429).json({ statusCode: 429, message: `Too many requests. Try again in ${Math.ceil(resetInMs / 1000)} s.` });
          return;
        }
        next();
      })
      .catch((e: Error) => {
        (opts.onStoreError ?? defaultOnError)?.(e);
        next();
      });
  };
}
