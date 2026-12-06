/** Scene descriptions become keyword searches; the best-fitting public domain photo is picked. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  findPublicDomainPhoto,
  isPublicDomainWork,
  pickStock,
  rankLibrary,
  stockQueries,
  suggestPublicDomainPhotos,
  type StockImage,
  type StockImageProvider,
  type StockSearchOptions,
} from './stock';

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

test('a one-word match on a passing word is not used; on the topic it is', async () => {
  const library: Record<string, ReturnType<typeof img>[]> = {
    'blue river mountains sea': [img('pup', 'A playful puppy on a bed', ['dog', 'blue'])],
    blue: [img('pup', 'A playful puppy on a bed', ['dog', 'blue'])],
    ocean: [img('waves', 'Ocean waves at dawn', ['ocean', 'water'])],
  };
  const provider: StockImageProvider = {
    name: 'fake',
    async search(q) {
      const results = library[q] ?? [];
      return { results, page: 1, pageCount: 1, total: results.length };
    },
    async get() {
      return null;
    },
  };
  const scene = 'A playful animated blue river winding through mountains and flowing into a sparkling sea, vibrant colors';
  assert.deepEqual(stockQueries(scene)[0], 'blue river mountains sea', 'mood and style words are not search words');
  assert.equal((await findPublicDomainPhoto(provider, scene, 'ocean'))?.id, 'waves', 'the on-topic photo wins');
  assert.equal(await findPublicDomainPhoto(provider, scene, 'salt'), null, 'only "blue" in common: animated background instead');
});

test('suggestions: matching public domain photos only, best first, none twice', async () => {
  const provider: StockImageProvider = {
    name: 'fake',
    async search(q) {
      const all: Record<string, StockImage[]> = {
        'red fox snow': [img('a', 'Red fox in snow'), img('b', 'Mountain lake'), img('c', 'Portrait of Mr Fox', ['portrait'])],
        'red fox': [img('a', 'Red fox in snow'), img('d', 'Fox')],
      };
      const results = all[q] ?? [];
      return { results, page: 1, pageCount: 1, total: results.length };
    },
    async get() {
      return null;
    },
  };
  const s = await suggestPublicDomainPhotos(provider, 'A red fox in the snow', 'foxes', { exclude: new Set(['d']) });
  assert.deepEqual(
    s.map((x) => x.image.id),
    ['a'],
  );
});

test('suggestions drop one-word look-alikes once there are strong matches', async () => {
  const provider: StockImageProvider = {
    name: 'fake',
    async search() {
      const results = [img('o1', 'Sleepy owl in the forest'), img('o2', 'Owl asleep in a forest tree'), img('h', 'Sleepy Hollow cemetery')];
      return { results, page: 1, pageCount: 1, total: results.length };
    },
    async get() {
      return null;
    },
  };
  const s = await suggestPublicDomainPhotos(provider, 'The sleepy owl watches over the forest', '');
  assert.deepEqual(s.map((x) => x.image.id).sort(), ['o1', 'o2']);
});

test('your own media is ranked by its tags; unrelated items are left out', () => {
  const lib = [
    { id: '1', tags: ['upload', 'beach'] },
    { id: '2', tags: ['fox', 'snow'] },
    { id: '3', tags: ['fox'] },
  ];
  assert.deepEqual(
    rankLibrary(lib, 'A fox in the snow').map((x) => x.asset.id),
    ['2', '3'],
  );
  const tired = [
    { id: 'fox', tags: ['fox', 'sleepy', 'yawn', 'snow'] },
    { id: 'owl', tags: ['owl', 'forest', 'night'] },
  ];
  assert.deepEqual(
    rankLibrary(tired, 'The sleepy owl wakes up to watch over the quiet forest').map((x) => x.asset.id),
    ['owl'],
    'one shared everyday word is not enough in a longer scene',
  );
});
