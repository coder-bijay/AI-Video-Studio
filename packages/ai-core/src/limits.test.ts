/** Many videos at once: limited parallel calls, busy answers waited out, repeated searches cached. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OpenverseProvider } from './stock';
import { politely, retryAfterMs, Semaphore, TtlCache } from './limits';

test('a semaphore never runs more than its size at once, and runs everything', async () => {
  const s = new Semaphore(2);
  let now = 0;
  let peak = 0;
  const work = Array.from({ length: 7 }, (_, i) =>
    s.run(async () => {
      peak = Math.max(peak, ++now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      return i;
    }),
  );
  assert.deepEqual(await Promise.all(work), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(peak, 2);
  assert.equal(s.inFlight, 0);
  await assert.rejects(
    s.run(async () => Promise.reject(new Error('boom'))),
    /boom/,
  );
  assert.equal(s.inFlight, 0, 'a failure frees its slot');
});

test('busy answers are waited out (Retry-After first, else growing back-off, capped), then tried again', async () => {
  const waits: number[] = [];
  const answers = [
    { status: 429, headers: { get: () => '3' } },
    { status: 503, headers: { get: () => null } },
    { status: 200, headers: { get: () => null } },
  ];
  let i = 0;
  const res = await politely(async () => answers[i++]!, { sleep: async (ms) => void waits.push(ms), random: () => 0.5, baseDelayMs: 1000, maxWaitMs: 2500 });
  assert.equal(res.status, 200);
  assert.deepEqual(waits, [2500, 2000], 'Retry-After 3 s capped at 2.5 s; then 1 s × 2');
  let calls = 0;
  const stillBusy = await politely(async () => (calls++, { status: 429 }), { retries: 2, sleep: async () => undefined });
  assert.equal(stillBusy.status, 429);
  assert.equal(calls, 3, 'gives up after its retries');
  assert.equal((await politely(async () => ({ status: 404 }), { sleep: async () => assert.fail('no wait') })).status, 404);
});

test('Retry-After as seconds or a date', () => {
  assert.equal(retryAfterMs('5'), 5000);
  assert.equal(retryAfterMs(new Date(10_000).toUTCString(), 4_000), 6000);
  assert.equal(retryAfterMs('soon'), null);
  assert.equal(retryAfterMs(null), null);
});

test('the cache expires entries and drops the oldest when full', () => {
  let t = 0;
  const c = new TtlCache<number>(100, 2, () => t);
  c.set('a', 1);
  c.set('b', 2);
  c.set('c', 3);
  assert.equal(c.get('a'), undefined);
  assert.equal(c.get('c'), 3);
  t = 200;
  assert.equal(c.get('c'), undefined);
});

test('the same stock search twice reaches the library once', async () => {
  let calls = 0;
  const p = new OpenverseProvider({
    fetch: async () => (
      calls++,
      { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ result_count: 0, page_count: 0, page: 1, results: [] }) }
    ),
  });
  await p.search('owl', { publicDomainOnly: true });
  await p.search('owl', { publicDomainOnly: true });
  await p.search('fox', { publicDomainOnly: true });
  assert.equal(calls, 2);
});

test('text AI calls wait out a per-minute limit (about two minutes) before giving up', async () => {
  const { TEXT_RETRY } = await import('./index');
  const waits: number[] = [];
  let calls = 0;
  const res = await politely(async () => ({ status: ++calls < 6 ? 429 : 200, headers: null }), {
    ...TEXT_RETRY,
    sleep: async (ms) => void waits.push(ms),
    random: () => 0.5,
  });
  assert.equal(res.status, 200, 'the sixth try gets through');
  assert.deepEqual(waits, [5_000, 10_000, 20_000, 40_000, 60_000]);
  assert.ok(waits.reduce((a, b) => a + b) >= 60_000, 'covers a full one-minute window');
});

test('a dropped connection is retried like a busy answer; other errors are not', async () => {
  let calls = 0;
  const res = await politely(
    async () => {
      if (++calls < 3) throw new TypeError('fetch failed');
      return { status: 200 };
    },
    { sleep: async () => undefined },
  );
  assert.equal(res.status, 200);
  assert.equal(calls, 3);
  await assert.rejects(
    politely(
      async () => {
        throw new TypeError('fetch failed');
      },
      { retries: 1, sleep: async () => undefined },
    ),
    /fetch failed/,
    'gives up after the last try',
  );
  let other = 0;
  await assert.rejects(
    politely(
      async () => {
        other++;
        throw new Error('bad key');
      },
      { sleep: async () => undefined },
    ),
    /bad key/,
  );
  assert.equal(other, 1);
});

test('each AI model gets its own call limit, so a busy model does not hold up the next one', async () => {
  const { providerLimits: limits, configureProviderLimits: configure } = await import('./limits');
  configure({ ai: 1 });
  const a = limits.aiFor('gemini/gemini-3.5-flash-lite');
  assert.equal(limits.aiFor('gemini/gemini-3.5-flash-lite'), a);
  let release!: () => void;
  const held = a.run(() => new Promise<void>((r) => (release = r)));
  // The other model answers while the first one's only slot is taken.
  assert.equal(await limits.aiFor('gemini/gemma-4-26b-a4b-it').run(async () => 'ok'), 'ok');
  release();
  await held;
  configure({ ai: 4 });
});
