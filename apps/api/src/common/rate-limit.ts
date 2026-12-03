import type { NextFunction, Request, Response } from 'express';

/**
 * Small fixed-window rate limiter (per IP + route group). Good enough for a
 * single API instance; swap for a Redis-backed limiter when scaling out.
 */
export function rateLimit(opts: { windowMs: number; max: number; prefix: string }) {
  const hits = new Map<string, { count: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = `${opts.prefix}:${req.ip}`;
    const h = hits.get(key);
    if (!h || h.reset < now) {
      hits.set(key, { count: 1, reset: now + opts.windowMs });
    } else if (++h.count > opts.max) {
      res.setHeader('Retry-After', Math.ceil((h.reset - now) / 1000));
      res.status(429).json({ statusCode: 429, message: 'Too many requests' });
      return;
    }
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    next();
  };
}
