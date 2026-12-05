/** Scene descriptions become keyword searches; the best-fitting public domain photo is picked. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findPublicDomainPhoto, isPublicDomainWork, pickStock, stockQueries, type StockImage, type StockImageProvider, type StockSearchOptions } from './stock';

test('a long scene description becomes main keywords, then fewer', () => {
  assert.deepEqual(stockQueries('A cute little green turtle sitting by the edge of a calm pond under a starry night'), [
    'green turtle pond starry',
    'green turtle',
    'green',
  ]);
});

test('punctuation, repeats and empty text are handled', () => {
  assert.deepEqual(stockQueries('Lions, lions — roaring!'), ['lions roaring', 'lions']);
  assert.deepEqual(stockQueries(''), []);
  assert.deepEqual(stockQueries('a the of'), []);
});

const img = (id: string, title: string, tags: string[] = [], license: StockImage['license'] = 'cc0', source = 'wikimedia'): StockImage => ({
  id,
  provider: 'openverse',
  title,
  url: `https://example.org/${id}.jpg`,
  thumbnailUrl: null,
  landingUrl: null,
  creator: null,
  creatorUrl: null,
  license,
  licenseVersion: null,
  licenseUrl: null,
  attribution: '',
  attributionRequired: false,
  source,
  width: null,
  height: null,
  tags,
});

test('only CC0 / Public Domain Mark from curated sources count as public domain', () => {
  assert.equal(isPublicDomainWork(img('1', 'x')), true);
  assert.equal(isPublicDomainWork(img('2', 'x', [], 'pdm', 'smithsonian')), true);
  assert.equal(isPublicDomainWork(img('3', 'x', [], 'by')), false, 'CC BY needs a credit');
  assert.equal(isPublicDomainWork(img('4', 'x', [], 'by-sa')), false);
  assert.equal(isPublicDomainWork(img('5', 'x', [], 'cc0', 'flickr')), false, 'self-labelled uploads are left out');
});

test('the photo whose title and tags fit the scene best wins; used ones are skipped', () => {
  const r = [img('a', 'Mountain lake'), img('b', 'Green sea turtle', ['ponds']), img('c', 'Turtle')];
  assert.equal(pickStock(r, 'A green turtle in a pond')?.id, 'b', 'word forms match (ponds ~ pond)');
  assert.equal(pickStock(r, 'A green turtle in a pond', new Set(['b']))?.id, 'c');
  assert.equal(pickStock([img('a', 'Mountain lake')], 'turtle'), null, 'unrelated photos are not used');
  assert.equal(pickStock([], 'turtle'), null);
});

test('pictures of people are only used when the scene is about people', () => {
  const portrait = img('p', 'Charles James Fox', ['portrait', 'person']);
  assert.equal(pickStock([portrait], 'A little fox in snowy woods'), null);
  assert.equal(pickStock([portrait], 'A portrait of a politician called Fox')?.id, 'p');
});

test('public domain search: keywords from the scene, then the topic; always public domain only', async () => {
  const calls: { q: string; o: StockSearchOptions }[] = [];
  const provider: StockImageProvider = {
    name: 'fake',
    async search(q, o = {}) {
      calls.push({ q, o });
      const results = q === 'owls' ? [img('owl', 'Owl in a forest')] : q === 'sleepy forest' ? [img('tree', 'A forest path')] : [];
      return { results, page: 1, pageCount: 1, total: results.length };
    },
    async get() {
      return null;
    },
  };
  const found = await findPublicDomainPhoto(provider, 'A sleepy forest', 'owls');
  assert.equal(found?.id, 'owl', 'keeps looking past a one-word match, then takes the best fit');
  assert.ok(calls.every((c) => c.o.publicDomainOnly === true));
  assert.deepEqual([...new Set(calls.map((c) => c.q))], ['sleepy forest', 'sleepy', 'owls']);
  assert.equal(await findPublicDomainPhoto(provider, 'nothing here', 'none'), null);
});
