/** Phase 8 — stock image API: search shape, provider errors, owner-scoped import as a job. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BadGatewayException, HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { StockRateLimitedError, type StockImage, type StockImageProvider } from '@avs/ai-core';
import { StockAutoPickSchema, StockImportSchema, StockSearchSchema, StockSuggestSchema } from '@avs/validation';
import { requireStorage, type AI, type Db, type JobsService } from '../common/common';
import { StockController } from './stock.controller';

const OWNER = { id: 'u1', email: 'a@b.c' };
const OTHER = { id: 'u2', email: 'x@y.z' };
const ID = '9b2e4a0c-65e2-4123-9664-76c940c801fa';
const IMG: StockImage = {
  id: ID,
  provider: 'openverse',
  title: 'Volcano',
  url: 'https://images.example/full.jpg',
  thumbnailUrl: 'https://api.openverse.org/v1/images/x/thumb/',
  landingUrl: 'https://www.flickr.com/photos/x/1',
  creator: 'NASA',
  creatorUrl: null,
  license: 'by',
  licenseVersion: '2.0',
  licenseUrl: null,
  attribution: '“Volcano” by NASA, CC BY 2.0',
  attributionRequired: true,
  source: 'nasa',
  width: 1,
  height: 1,
  tags: [],
};

function setup(provider: Partial<StockImageProvider> | null = {}) {
  const started: unknown[][] = [];
  const db = {
    client: {
      project: {
        findFirst: async ({ where }: { where: { id: string; ownerId: string } }) => (where.id === 'p1' && where.ownerId === 'u1' ? { id: 'p1' } : null),
      },
    },
  } as unknown as Db;
  const ai = {
    stock:
      provider === null
        ? null
        : { name: 'openverse', search: async () => ({ results: [IMG], page: 1, pageCount: 1, total: 1 }), get: async () => IMG, ...provider },
  } as unknown as AI;
  const jobs = {
    start: async (...args: unknown[]) => {
      started.push(args);
      return { jobId: 'j1', status: 'QUEUED' };
    },
  } as unknown as JobsService;
  return { ctrl: new StockController(db, ai, jobs), started };
}

test('search returns results without the full-size URL', async () => {
  const r = await setup().ctrl.search(StockSearchSchema.parse({ q: 'volcano' }));
  assert.equal(r.provider, 'openverse');
  assert.equal(r.results.length, 1);
  assert.equal('url' in r.results[0]!, false);
  assert.equal(r.results[0]!.attribution, IMG.attribution);
});

test('provider rate limit → 429 with a retry hint; other failures → 502', async () => {
  const limited = setup({
    search: async () => {
      throw new StockRateLimitedError(30);
    },
  });
  await assert.rejects(limited.ctrl.search(StockSearchSchema.parse({ q: 'volcano' })), (e: unknown) => {
    assert.ok(e instanceof HttpException);
    assert.equal(e.getStatus(), 429);
    assert.match(JSON.stringify(e.getResponse()), /30s/);
    return true;
  });
  const down = setup({
    search: async () => {
      throw new Error('ECONNRESET');
    },
  });
  await assert.rejects(down.ctrl.search(StockSearchSchema.parse({ q: 'volcano' })), BadGatewayException);
});

test('turned off → 404 for search and import', async () => {
  const { ctrl } = setup(null);
  await assert.rejects(ctrl.search(StockSearchSchema.parse({ q: 'volcano' })), NotFoundException);
  await assert.rejects(ctrl.import(OWNER, StockImportSchema.parse({ projectId: 'p1', externalId: ID })), NotFoundException);
});

test('import is a job scoped to the owner’s project and carries only ids', async () => {
  const { ctrl, started } = setup();
  assert.deepEqual(await ctrl.import(OWNER, StockImportSchema.parse({ projectId: 'p1', externalId: ID })), { jobId: 'j1', status: 'QUEUED' });
  assert.deepEqual(started[0], [
    'u1',
    'IMPORT_ASSET',
    'import-asset',
    { type: 'Project', id: 'p1' },
    { projectId: 'p1', provider: 'openverse', externalId: ID, publicDomainOnly: true },
  ]);
  await assert.rejects(ctrl.import(OTHER, StockImportSchema.parse({ projectId: 'p1', externalId: ID })), NotFoundException);
  assert.equal(started.length, 1);
});

test('validation: short queries, non-uuid ids and URLs are refused', () => {
  assert.equal(StockSearchSchema.safeParse({ q: 'a' }).success, false);
  assert.equal(StockSearchSchema.safeParse({ q: 'volcano', page: '99' }).success, false);
  assert.equal(StockImportSchema.safeParse({ projectId: 'p1', externalId: 'https://evil.example/x.jpg' }).success, false);
  assert.equal(StockImportSchema.safeParse({ projectId: 'p1', externalId: ID, provider: 'other' }).success, false);
});

test('storage that was never configured is refused at once, with a plain explanation', () => {
  assert.throws(
    () => requireStorage({ NODE_ENV: 'production', S3_ENDPOINT: 'http://localhost:9000' }),
    (e: unknown) => e instanceof ServiceUnavailableException && /File storage is not set up/.test(e.message),
  );
  assert.doesNotThrow(() => requireStorage({ NODE_ENV: 'production', S3_ENDPOINT: 'https://acc.r2.cloudflarestorage.com' }));
});

test('search is always public domain only, even when an old client asks otherwise', async () => {
  const seen: unknown[] = [];
  const { ctrl } = setup({ search: async (_q, o) => (seen.push(o), { results: [], page: 1, pageCount: 0, total: 0 }) });
  await ctrl.search(StockSearchSchema.parse({ q: 'volcano' }));
  await ctrl.search(StockSearchSchema.parse({ q: 'volcano', publicDomain: '0' }));
  assert.deepEqual(
    seen.map((o) => (o as { publicDomainOnly: boolean }).publicDomainOnly),
    [true, true],
  );
});

test('auto-pick: finds the best public domain photo for a scene, imports it as a public-domain-only job, owner-scoped', async () => {
  const PD = { ...IMG, license: 'cc0' as const, source: 'wikimedia', title: 'Owl in a tree', attributionRequired: false };
  const queries: string[] = [];
  const { ctrl, started } = setup({ search: async (q) => (queries.push(q), { results: q === 'owl tree' ? [PD] : [], page: 1, pageCount: 1, total: 1 }) });
  const r = await ctrl.autoPick(OWNER, StockAutoPickSchema.parse({ projectId: 'p1', sceneText: 'An owl in a tree', topic: 'owls' }));
  assert.equal(r.image.id, ID);
  assert.equal('url' in r.image, false, 'no full-size URL to the browser');
  assert.deepEqual(started[0]![4], { projectId: 'p1', provider: 'openverse', externalId: ID, publicDomainOnly: true });
  assert.equal(queries[0], 'owl tree');

  await assert.rejects(ctrl.autoPick(OTHER, StockAutoPickSchema.parse({ projectId: 'p1', sceneText: 'owl' })), NotFoundException);
  const none = setup({ search: async () => ({ results: [], page: 1, pageCount: 0, total: 0 }) });
  await assert.rejects(none.ctrl.autoPick(OWNER, StockAutoPickSchema.parse({ projectId: 'p1', sceneText: 'owl' })), /No public domain photo/);
  assert.equal(StockAutoPickSchema.safeParse({ projectId: 'p1' }).success, false, 'needs a scene description or topic');
});

test('suggest: only matching media — the owner’s own by tags, then public domain photos; a busy library is a note, not an error', async () => {
  const PD = { ...IMG, license: 'cc0' as const, source: 'wikimedia', title: 'Red fox in snow', attributionRequired: false };
  const { ctrl } = setup({
    search: async () => ({ results: [PD, { ...PD, id: '1b2e4a0c-65e2-4123-9664-76c940c801fa', title: 'Beach' }], page: 1, pageCount: 1, total: 2 }),
  });
  const db = (ctrl as unknown as { db: { client: Record<string, unknown> } }).db.client;
  db.asset = {
    findMany: async ({ where }: { where: { ownerId: string } }) =>
      where.ownerId === 'u1'
        ? [
            { id: 'a1', type: 'IMAGE', tags: ['upload', 'fox', 'snow'], license: null, provider: null },
            { id: 'a2', type: 'IMAGE', tags: ['beach'], license: null, provider: null },
          ]
        : [],
  };
  const r = await ctrl.suggest(OWNER, StockSuggestSchema.parse({ projectId: 'p1', sceneText: 'A red fox in the snow' }));
  assert.deepEqual(
    r.library.map((x) => x.assetId),
    ['a1'],
  );
  assert.deepEqual(
    r.stock.map((x) => x.title),
    ['Red fox in snow'],
  );
  assert.equal('url' in r.stock[0]!, false);
  await assert.rejects(ctrl.suggest(OTHER, StockSuggestSchema.parse({ projectId: 'p1', sceneText: 'fox' })), NotFoundException);

  const busy = setup({ search: async () => Promise.reject(new StockRateLimitedError(30)) });
  (busy.ctrl as unknown as { db: { client: Record<string, unknown> } }).db.client.asset = { findMany: async () => [] };
  const b = await busy.ctrl.suggest(OWNER, StockSuggestSchema.parse({ projectId: 'p1', sceneText: 'fox' }));
  assert.match(b.stockNote ?? '', /busy/);
});
