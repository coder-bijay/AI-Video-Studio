/** Rate limits: per client and route group, shared through Redis when asked, never an outage. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Request, Response } from 'express';
import { memoryHitStore, rateLimit, redisHitStore, type HitStore, type RedisLike } from './rate-limit';

function call(mw: ReturnType<typeof rateLimit>, ip = '1.1.1.1') {
  return new Promise<{ status: number; retryAfter?: string }>((resolve) => {
    const headers: Record<string, string> = {};
    const res = {
      setHeader: (k: string, v: number) => void (headers[k] = String(v)),
      status: (s: number) => ({ json: () => resolve({ status: s, retryAfter: headers['Retry-After'] }) }),
    } as unknown as Response;
    mw({ ip } as Request, res, (() => resolve({ status: 200 })) as NextFunction);
  });
}

test('over the limit → 429 with Retry-After; other clients and new windows are unaffected', async () => {
  let t = 0;
  const mw = rateLimit({ prefix: 't', windowMs: 60_000, max: 2, store: memoryHitStore(() => t) });
  assert.equal((await call(mw)).status, 200);
  assert.equal((await call(mw)).status, 200);
  const third = await call(mw);
  assert.equal(third.status, 429);
  assert.equal(third.retryAfter, '60');
  assert.equal((await call(mw, '2.2.2.2')).status, 200);
  t = 61_000;
  assert.equal((await call(mw)).status, 200);
});

test('the shared Redis store counts across instances; a store failure lets requests through', async () => {
  const counts = new Map<string, number>();
  const redis: RedisLike = {
    multi() {
      const ops: (() => unknown)[] = [];
      const chain = {
        incr: (k: string) => ops.push(() => counts.set(k, (counts.get(k) ?? 0) + 1).get(k)),
        pexpire: () => ops.push(() => 1),
        pttl: () => ops.push(() => 30_000),
        exec: async () => ops.map((op) => [null, op()] as [Error | null, unknown]),
      };
      return chain;
    },
  };
  const a = rateLimit({ prefix: 's', windowMs: 60_000, max: 1, store: redisHitStore(redis) });
  const b = rateLimit({ prefix: 's', windowMs: 60_000, max: 1, store: redisHitStore(redis) });
  assert.equal((await call(a)).status, 200);
  const second = await call(b);
  assert.equal(second.status, 429, 'the other instance sees the same count');
  assert.equal(second.retryAfter, '30');

  const errors: string[] = [];
  const broken: HitStore = { hit: async () => Promise.reject(new Error('redis down')) };
  const mw = rateLimit({ prefix: 'x', windowMs: 1000, max: 1, store: broken, onStoreError: (e) => errors.push(e.message) });
  assert.equal((await call(mw)).status, 200);
  assert.deepEqual(errors, ['redis down']);
});
