import assert from 'node:assert/strict';
import test from 'node:test';
import { createStockImageProvider, creditLine, OpenverseProvider, StockRateLimitedError, toStockImage } from './stock';

const ID = '9b2e4a0c-65e2-4123-9664-76c940c801fa';
const result = (over: Record<string, unknown> = {}) => ({
  id: ID,
  title: 'Volcano Eruption',
  foreign_landing_url: 'https://www.flickr.com/photos/x/1',
  url: 'https://live.staticflickr.com/1/1_b.jpg',
  creator: 'NASA Goddard',
  creator_url: 'https://www.flickr.com/photos/x',
  license: 'by',
  license_version: '2.0',
  license_url: 'https://creativecommons.org/licenses/by/2.0/',
  provider: 'flickr',
  source: 'nasa',
  mature: false,
  width: 1024,
  height: 576,
  thumbnail: `https://api.openverse.org/v1/images/${ID}/thumb/`,
  tags: [{ name: 'volcano' }],
  ...over,
});

function fakeFetch(status: number, body: unknown, seen: string[] = [], headers: Record<string, string> = {}) {
  return async (url: string, init: { headers: Record<string, string> }) => {
    seen.push(url);
    assert.ok(init.headers['user-agent']);
    return { ok: status < 400, status, headers: { get: (k: string) => headers[k] ?? null }, json: async () => body };
  };
}

test('search asks only for commercial-safe licences and non-mature results', async () => {
  const seen: string[] = [];
  const p = new OpenverseProvider({ fetch: fakeFetch(200, { result_count: 1, page_count: 1, page: 1, results: [result()] }, seen) });
  const r = await p.search('  volcano  ', { pageSize: 50, orientation: 'tall' });
  const u = new URL(seen[0]!);
  assert.equal(u.searchParams.get('q'), 'volcano');
  assert.equal(u.searchParams.get('license'), 'cc0,pdm,by,by-sa');
  assert.equal(u.searchParams.get('mature'), 'false');
  assert.equal(u.searchParams.get('page_size'), '20', 'capped at the anonymous limit');
  assert.equal(u.searchParams.get('aspect_ratio'), 'tall');
  assert.equal(r.results.length, 1);
  const img = r.results[0]!;
  assert.equal(img.license, 'by');
  assert.equal(img.attributionRequired, true);
  assert.equal(
    img.attribution,
    '“Volcano Eruption” by NASA Goddard, CC BY 2.0 (https://www.flickr.com/photos/x/1 · https://creativecommons.org/licenses/by/2.0/)',
  );
});

test('results with a disallowed licence, mature flag or bad shape are dropped even if the API returns them', async () => {
  const p = new OpenverseProvider({
    fetch: fakeFetch(200, {
      result_count: 5,
      page_count: 1,
      page: 1,
      results: [
        result({ license: 'by-nc' }),
        result({ license: 'by-nd' }),
        result({ mature: true }),
        result({ id: 'not-a-uuid' }),
        result({ url: 'javascript:alert(1)' }),
        result({ license: 'cc0' }),
      ],
    }),
  });
  const r = await p.search('x');
  assert.deepEqual(
    r.results.map((x) => x.license),
    ['cc0'],
  );
  assert.equal(r.results[0]!.attributionRequired, false);
});

test('an empty query makes no request', async () => {
  const seen: string[] = [];
  const r = await new OpenverseProvider({ fetch: fakeFetch(200, {}, seen) }).search('   ');
  assert.equal(r.results.length, 0);
  assert.equal(seen.length, 0);
});

test('get looks a work up by id, refuses malformed ids and returns null for 404', async () => {
  const seen: string[] = [];
  assert.equal((await new OpenverseProvider({ fetch: fakeFetch(200, result(), seen) }).get(ID))?.id, ID);
  assert.equal(seen[0], `https://api.openverse.org/v1/images/${ID}/`);
  assert.equal(await new OpenverseProvider({ fetch: fakeFetch(200, result(), seen) }).get('../../admin'), null);
  assert.equal(seen.length, 1, 'no request for a malformed id');
  assert.equal(await new OpenverseProvider({ fetch: fakeFetch(404, {}) }).get(ID), null);
  assert.equal(await new OpenverseProvider({ fetch: fakeFetch(200, result({ license: 'by-nc' })) }).get(ID), null);
});

test('429 is reported with Retry-After; other errors are thrown', async () => {
  await assert.rejects(new OpenverseProvider({ fetch: fakeFetch(429, {}, [], { 'retry-after': '30' }), busyRetries: 0 }).search('x'), (e: unknown) => {
    assert.ok(e instanceof StockRateLimitedError);
    assert.equal(e.retryAfterSec, 30);
    return true;
  });
  await assert.rejects(new OpenverseProvider({ fetch: fakeFetch(500, {}) }).search('x'), /status 500/);
  await assert.rejects(new OpenverseProvider({ fetch: fakeFetch(200, { nope: 1 }) }).search('x'), /unexpected shape/);
});

test('credit lines for public-domain works and missing creators', () => {
  const img = toStockImage(result({ license: 'pdm', creator: null, title: '' }))!;
  assert.equal(img.title, 'Untitled');
  assert.equal(creditLine(img), '“Untitled”, Public Domain Mark (https://www.flickr.com/photos/x/1 · https://creativecommons.org/licenses/by/2.0/)');
});

test('factory: openverse by default, none disables, unknown throws', () => {
  assert.equal(createStockImageProvider({})?.name, 'openverse');
  assert.equal(createStockImageProvider({ STOCK_IMAGE_PROVIDER: 'none' }), null);
  assert.throws(() => createStockImageProvider({ STOCK_IMAGE_PROVIDER: 'x' }), /Unknown/);
});

test('public domain only: asks for CC0 / PDM without self-labelled sources, and drops anything else it gets back', async () => {
  const seen: string[] = [];
  const body = {
    result_count: 3,
    page_count: 1,
    page: 1,
    results: [result({ license: 'cc0', source: 'wikimedia' }), result({ license: 'by', source: 'wikimedia' }), result({ license: 'pdm', source: 'flickr' })],
  };
  const r = await new OpenverseProvider({ fetch: fakeFetch(200, body, seen) }).search('volcano', { publicDomainOnly: true });
  const u = new URL(seen[0]!);
  assert.equal(u.searchParams.get('license'), 'cc0,pdm');
  assert.equal(u.searchParams.get('excluded_source'), 'flickr');
  assert.deepEqual(
    r.results.map((x) => [x.license, x.source]),
    [['cc0', 'wikimedia']],
  );
});
