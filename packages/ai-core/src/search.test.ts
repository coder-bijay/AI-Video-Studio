import assert from 'node:assert/strict';
import test from 'node:test';
import { MockTextProvider, type TextAIProvider } from './index';
import {
  AiSourceSearchProvider,
  createSearchProvider,
  DEFAULT_WIKIPEDIA_USER_AGENT,
  FallbackSearchProvider,
  NoSearchProvider,
  SearchRateLimitedError,
  sourceTypeFromHost,
  WikipediaSearchProvider,
  type OpenedPage,
} from './search';
import { parseSuggestedPages } from './model-output';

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

const longText = 'Lions live in prides. '.repeat(20);
const fakeAi = (urls: string[]) =>
  ({ name: 'gemini', model: 'g', suggestSources: async () => urls.map((url) => ({ url, title: 'Suggested' })) }) as unknown as TextAIProvider;
const noPages = async (): Promise<OpenedPage> => ({ accessible: false, url: '', text: '' });

test('factory: the writing AI finds sources (Wikipedia as fallback); without one, Wikipedia or none', () => {
  const mock = new MockTextProvider();
  const ai = fakeAi([]);
  assert.ok(createSearchProvider({}, { ai: mock, openPage: noPages }) instanceof NoSearchProvider);
  assert.ok(createSearchProvider({ WIKIPEDIA_USER_AGENT: 'Studio/1 (ops@example.test)' }, { ai: mock, openPage: noPages }) instanceof WikipediaSearchProvider);
  assert.ok(createSearchProvider({}, { ai, openPage: noPages }) instanceof AiSourceSearchProvider);
  const both = createSearchProvider({ WIKIPEDIA_USER_AGENT: 'x' }, { ai, openPage: noPages });
  assert.ok(both instanceof FallbackSearchProvider);
  assert.equal(both.name, 'ai+wikipedia');
  assert.ok(createSearchProvider({ SEARCH_PROVIDER: 'wikipedia' }, { ai, openPage: noPages }) instanceof WikipediaSearchProvider);
  assert.ok(createSearchProvider({ SEARCH_PROVIDER: 'none' }, { ai, openPage: noPages }) instanceof NoSearchProvider);
  assert.throws(() => createSearchProvider({ SEARCH_PROVIDER: 'ai' }, { ai: mock, openPage: noPages }), /OPENAI_API_KEY, GEMINI_API_KEY or ANTHROPIC_API_KEY/);
  assert.throws(() => createSearchProvider({ SEARCH_PROVIDER: 'google' }, { ai, openPage: noPages }), /Unknown SEARCH_PROVIDER/);
});

test('AI-suggested pages count only when they open; the excerpt is the page text, never the model', async () => {
  const opened: string[] = [];
  const pages: Record<string, OpenedPage> = {
    'https://www.nationalgeographic.com/lion': {
      accessible: true,
      url: 'https://www.nationalgeographic.com/animals/lion',
      title: 'African lion',
      text: longText,
    },
    'https://made-up.example.org/lion': { accessible: false, url: 'https://made-up.example.org/lion', text: '' },
    'https://zoo.example.edu/empty': { accessible: true, url: 'https://zoo.example.edu/empty', text: 'Cookie banner' },
  };
  const p = new AiSourceSearchProvider(fakeAi([...Object.keys(pages), 'https://throws.example.com/x']), async (u) => {
    opened.push(u);
    const page = pages[u];
    if (!page) throw new Error('network');
    return page;
  });
  const r = await p.search('  how loud is a lion roar ');
  assert.equal(opened.length, 4);
  assert.deepEqual(
    r.map((s) => [s.url, s.title, s.publisher, s.type, s.retrieved]),
    [['https://www.nationalgeographic.com/animals/lion', 'African lion', 'nationalgeographic.com', 'REFERENCE', true]],
  );
  assert.equal(r[0]!.excerpt, longText);
  assert.deepEqual(await p.search('   '), []);
});

test('the fallback runs only when the first provider finds nothing', async () => {
  const one = {
    name: 'ai',
    search: async (q: string) => (q === 'hit' ? [{ url: 'https://a.example.com', title: 'A', publisher: 'a', type: 'OTHER' as const, excerpt: '' }] : []),
  };
  let second = 0;
  const two = { name: 'wikipedia', search: async () => (second++, []) };
  const f = new FallbackSearchProvider(one, two);
  assert.equal((await f.search('hit')).length, 1);
  assert.equal(second, 0);
  await f.search('miss');
  assert.equal(second, 1);
});

test('suggested pages: https only, no credentials, at most five, duplicates and junk dropped; demo AI suggests none', async () => {
  const r = parseSuggestedPages({
    sources: [
      { url: 'https://en.wikipedia.org/wiki/Lion#Roar', title: 'Lion' },
      { url: 'https://en.wikipedia.org/wiki/Lion', title: 'dup' },
      { url: 'http://insecure.example.com/x', title: 'x' },
      { url: 'https://user:pw@example.com/x', title: 'x' },
      { url: 'not a url' },
      'https://string-only.example.com',
      { url: 'https://localhost/x', title: 'x' },
      ...['a', 'b', 'c', 'd', 'e'].map((x) => ({ url: `https://${x}.example.com/`, title: x })),
    ],
  });
  assert.deepEqual(
    r.map((x) => x.url),
    ['https://en.wikipedia.org/wiki/Lion', 'https://a.example.com/', 'https://b.example.com/', 'https://c.example.com/', 'https://d.example.com/'],
  );
  assert.deepEqual(parseSuggestedPages({ nope: 1 }), []);
  assert.deepEqual(await new MockTextProvider().suggestSources(), []);
  assert.equal(sourceTypeFromHost('www.nps.gov'), 'OFFICIAL_DOCUMENTATION');
  assert.equal(sourceTypeFromHost('ox.ac.uk'), 'INSTITUTION');
  assert.equal(sourceTypeFromHost('blog.example.com'), 'OTHER');
});
