import assert from 'node:assert/strict';
import test from 'node:test';
import { createSearchProvider, DEFAULT_WIKIPEDIA_USER_AGENT, NoSearchProvider, SearchRateLimitedError, WikipediaSearchProvider } from './search';

const page = (over: Record<string, unknown> = {}) => ({
  pageid: 1,
  title: 'Volcano',
  index: 1,
  canonicalurl: 'https://en.wikipedia.org/wiki/Volcano',
  fullurl: 'https://en.wikipedia.org/wiki/Volcano',
  lastrevid: 123456,
  extract: 'A volcano is a rupture in the crust of a planetary-mass object.',
  revisions: [{ timestamp: '2026-11-02T20:42:18Z' }],
  ...over,
});

function fakeFetch(body: unknown, status = 200, headers: Record<string, string> = {}) {
  const calls: { url: string; headers: Record<string, string>; at: number }[] = [];
  const fn = async (url: string, init: { headers: Record<string, string> }) => {
    calls.push({ url, headers: init.headers, at: Date.now() });
    return { ok: status >= 200 && status < 300, status, headers: { get: (n: string) => headers[n] ?? null }, json: async () => body };
  };
  return { fn, calls };
}
const fast = { minIntervalMs: 0 };

test('maps API pages to REFERENCE sources with revision permalinks, in rank order', async () => {
  const f = fakeFetch({
    query: {
      pages: [page({ pageid: 2, title: 'Active volcano', index: 2, lastrevid: 9, canonicalurl: 'https://en.wikipedia.org/wiki/Active_volcano' }), page()],
    },
  });
  const r = await new WikipediaSearchProvider({ ...fast, fetch: f.fn }).search('  how volcanoes erupt ');
  assert.deepEqual(
    r.map((s) => s.url),
    ['https://en.wikipedia.org/w/index.php?title=Volcano&oldid=123456', 'https://en.wikipedia.org/w/index.php?title=Active_volcano&oldid=9'],
  );
  assert.deepEqual(r[0], {
    url: 'https://en.wikipedia.org/w/index.php?title=Volcano&oldid=123456',
    title: 'Volcano',
    publisher: 'Wikipedia',
    publishedAt: '2026-11-02T20:42:18Z',
    type: 'REFERENCE',
    excerpt: 'A volcano is a rupture in the crust of a planetary-mass object.',
    excerptComplete: true,
  });
  const u = new URL(f.calls[0]!.url);
  assert.equal(u.host, 'en.wikipedia.org');
  assert.equal(u.searchParams.get('gsrsearch'), 'how volcanoes erupt');
  assert.equal(u.searchParams.get('gsrnamespace'), '0');
  assert.equal(f.calls[0]!.headers['user-agent'], DEFAULT_WIKIPEDIA_USER_AGENT);
});

test('skips disambiguation pages, empty extracts and pages off the searched wiki', async () => {
  const f = fakeFetch({
    query: {
      pages: [
        page({ pageid: 3, title: 'Mercury', pageprops: { disambiguation: '' } }),
        page({ pageid: 4, title: 'Empty', extract: '   ' }),
        page({ pageid: 5, title: 'Elsewhere', canonicalurl: 'https://evil.example.com/wiki/X', fullurl: 'https://evil.example.com/wiki/X' }),
        page(),
      ],
    },
  });
  const r = await new WikipediaSearchProvider({ ...fast, fetch: f.fn }).search('x');
  assert.deepEqual(
    r.map((s) => s.title),
    ['Volcano'],
  );
});

test('no results and blank queries return nothing; nothing is invented', async () => {
  assert.deepEqual(await new WikipediaSearchProvider({ ...fast, fetch: fakeFetch({ batchcomplete: true }).fn }).search('zzzz'), []);
  const f = fakeFetch({});
  assert.deepEqual(await new WikipediaSearchProvider({ ...fast, fetch: f.fn }).search('   '), []);
  assert.equal(f.calls.length, 0);
});

test('HTTP errors, API errors and unexpected shapes fail loudly (the job retries)', async () => {
  await assert.rejects(new WikipediaSearchProvider({ ...fast, fetch: fakeFetch({}, 503).fn }).search('x'), /status 503/);
  await assert.rejects(new WikipediaSearchProvider({ ...fast, fetch: fakeFetch({ error: { code: 'maxlag' } }).fn }).search('x'), /maxlag/);
  await assert.rejects(new WikipediaSearchProvider({ ...fast, fetch: fakeFetch({ query: { pages: [{ title: 1 }] } }).fn }).search('x'), /unexpected shape/);
});

test('language edition and user agent are configurable; bad languages are refused', async () => {
  const f = fakeFetch({
    query: { pages: [page({ canonicalurl: 'https://ne.wikipedia.org/wiki/X', fullurl: 'https://ne.wikipedia.org/wiki/X', title: 'ज्वालामुखी' })] },
  });
  const r = await new WikipediaSearchProvider({ ...fast, lang: 'ne', userAgent: 'Ops/1 (ops@example.test)', fetch: f.fn }).search('ज्वालामुखी');
  assert.equal(new URL(f.calls[0]!.url).host, 'ne.wikipedia.org');
  assert.equal(f.calls[0]!.headers['user-agent'], 'Ops/1 (ops@example.test)');
  assert.ok(r[0]!.url.startsWith('https://ne.wikipedia.org/w/index.php?title='));
  assert.throws(() => new WikipediaSearchProvider({ lang: 'en.evil.com/' }), /Invalid Wikipedia language/);
});

test('a 429 is a rate-limit error carrying Retry-After and the fix', async () => {
  const err = await new WikipediaSearchProvider({ ...fast, fetch: fakeFetch({}, 429, { 'retry-after': '30' }).fn }).search('x').catch((e: unknown) => e);
  assert.ok(err instanceof SearchRateLimitedError);
  assert.equal(err.retryAfterSec, 30);
  assert.match(err.message, /WIKIPEDIA_USER_AGENT/);
});

test('requests from one process are spaced out', async () => {
  const f = fakeFetch({ query: { pages: [] } });
  const w = new WikipediaSearchProvider({ minIntervalMs: 120, fetch: f.fn });
  await Promise.all([w.search('a'), w.search('b'), w.search('c')]);
  assert.equal(f.calls.length, 3);
  assert.ok(f.calls[1]!.at - f.calls[0]!.at >= 110 && f.calls[2]!.at - f.calls[1]!.at >= 110);
});

test('factory: Wikipedia only with an operator user agent (or explicitly), none otherwise, unknown refused', () => {
  assert.ok(createSearchProvider({}) instanceof NoSearchProvider);
  assert.ok(createSearchProvider({ WIKIPEDIA_USER_AGENT: 'Studio/1 (ops@example.test)' }) instanceof WikipediaSearchProvider);
  assert.ok(createSearchProvider({ SEARCH_PROVIDER: 'wikipedia' }) instanceof WikipediaSearchProvider);
  assert.ok(createSearchProvider({ SEARCH_PROVIDER: 'none', WIKIPEDIA_USER_AGENT: 'x' }) instanceof NoSearchProvider);
  assert.throws(() => createSearchProvider({ SEARCH_PROVIDER: 'google' }), /Unknown SEARCH_PROVIDER/);
});
