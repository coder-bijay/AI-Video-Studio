import assert from 'node:assert/strict';
import test from 'node:test';
import type { StockImage, StockImageProvider } from '@avs/ai-core';
import { importStockImage, StockImportError, type StockAssetRow, type StockImportDeps } from './stock-import';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
const ID = '9b2e4a0c-65e2-4123-9664-76c940c801fa';
const IMG: StockImage = {
  id: ID,
  provider: 'openverse',
  title: 'Volcano',
  url: 'https://images.example/v.png',
  thumbnailUrl: null,
  landingUrl: 'https://www.flickr.com/photos/x/1',
  creator: 'NASA',
  creatorUrl: null,
  license: 'by',
  licenseVersion: '2.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
  attribution: '“Volcano” by NASA, CC BY 2.0',
  attributionRequired: true,
  source: 'nasa',
  width: 10,
  height: 10,
  tags: ['volcano'],
};

function harness(over: { img?: StockImage | null; body?: Buffer; owned?: boolean; prior?: string | null } = {}) {
  const calls = {
    get: [] as string[],
    download: [] as string[],
    put: [] as string[],
    rows: [] as (StockAssetRow & { scanStatus: string })[],
    confirmed: [] as [string, string][],
  };
  const provider: StockImageProvider = {
    name: 'openverse',
    search: async () => ({ results: [], page: 1, pageCount: 0, total: 0 }),
    get: async (id) => {
      calls.get.push(id);
      return over.img === undefined ? IMG : over.img;
    },
  };
  const deps: StockImportDeps = {
    provider,
    download: async (url) => {
      calls.download.push(url);
      return over.body ?? PNG;
    },
    keyFor: (o, p, ext) => `${o}/${p}/k.${ext}`,
    put: async (key) => {
      calls.put.push(key);
    },
    store: {
      projectOwned: async () => over.owned ?? true,
      existing: async () => over.prior ?? null,
      createPending: async (row) => {
        calls.rows.push(row);
        return 'asset1';
      },
      confirm: async (id, sum) => {
        calls.confirmed.push([id, sum]);
      },
    },
  };
  return { deps, calls };
}
const P = { ownerId: 'owner1', projectId: 'proj1', externalId: ID };

test('imports with the URL from the provider, records provenance and confirms with a checksum', async () => {
  const { deps, calls } = harness();
  assert.deepEqual(await importStockImage(P, deps), { assetId: 'asset1', reused: false });
  assert.deepEqual(calls.get, [ID]);
  assert.deepEqual(calls.download, ['https://images.example/v.png']);
  assert.deepEqual(calls.put, ['owner1/proj1/k.png']);
  const row = calls.rows[0]!;
  assert.equal(row.mimeType, 'image/png');
  assert.equal(row.license, 'CC BY 2.0');
  assert.equal(row.sourceUrl, 'https://www.flickr.com/photos/x/1');
  assert.deepEqual(row.tags, ['stock', 'volcano']);
  const stock = (row.generation as { stock: Record<string, unknown> }).stock;
  assert.equal(stock.externalId, ID);
  assert.equal(stock.attributionRequired, true);
  assert.equal(stock.attribution, IMG.attribution);
  assert.equal(calls.confirmed[0]![0], 'asset1');
  assert.match(calls.confirmed[0]![1], /^[0-9a-f]{64}$/);
});

test('a repeat import of the same work into the same project reuses the asset', async () => {
  const { deps, calls } = harness({ prior: 'old' });
  assert.deepEqual(await importStockImage(P, deps), { assetId: 'old', reused: true });
  assert.equal(calls.download.length, 0);
});

test('another owner’s (or a deleted) project is refused before any lookup', async () => {
  const { deps, calls } = harness({ owned: false });
  await assert.rejects(importStockImage(P, deps), StockImportError);
  assert.equal(calls.get.length, 0);
});

test('a work that disappeared or lost its allowed licence is refused', async () => {
  const { deps, calls } = harness({ img: null });
  await assert.rejects(importStockImage(P, deps), /no longer available/);
  assert.equal(calls.download.length, 0);
});

test('a download that is not a JPEG/PNG/WebP image is refused and nothing is stored', async () => {
  for (const body of [Buffer.from('<html>not an image</html>'), Buffer.from('ID3' + 'x'.repeat(20))]) {
    const { deps, calls } = harness({ body });
    await assert.rejects(importStockImage(P, deps), /not a JPEG, PNG or WebP/);
    assert.equal(calls.rows.length, 0);
    assert.equal(calls.put.length, 0);
  }
});

test('if storing fails the row stays unconfirmed (retention removes it)', async () => {
  const { deps, calls } = harness();
  deps.put = async () => {
    throw new Error('S3 down');
  };
  await assert.rejects(importStockImage(P, deps), /S3 down/);
  assert.equal(calls.rows.length, 1);
  assert.equal(calls.confirmed.length, 0);
});

test('with scanning on, a flagged image is refused before anything is stored; a clean one is recorded as CLEAN', async () => {
  const bad = harness();
  bad.deps.scan = async () => ({ clean: false, signature: 'Test.Sig' });
  await assert.rejects(importStockImage(P, bad.deps), /flagged by the malware scanner \(Test.Sig\)/);
  assert.equal(bad.calls.rows.length + bad.calls.put.length, 0);
  const good = harness();
  good.deps.scan = async () => ({ clean: true });
  await importStockImage(P, good.deps);
  assert.equal(good.calls.rows[0]!.scanStatus, 'CLEAN');
  const off = harness();
  await importStockImage(P, off.deps);
  assert.equal(off.calls.rows[0]!.scanStatus, 'NOT_SCANNED');
});

test('public domain only (auto mode): CC BY or a self-labelled source is refused on the live record, before downloading', async () => {
  for (const img of [IMG, { ...IMG, license: 'cc0' as const, source: 'flickr' }]) {
    const { deps, calls } = harness({ img });
    await assert.rejects(importStockImage({ ...P, publicDomainOnly: true }, deps), /not public domain/);
    assert.equal(calls.download.length, 0);
  }
  const { deps } = harness({ img: { ...IMG, license: 'cc0', source: 'wikimedia', attributionRequired: false } });
  assert.equal((await importStockImage({ ...P, publicDomainOnly: true }, deps)).reused, false);
});
