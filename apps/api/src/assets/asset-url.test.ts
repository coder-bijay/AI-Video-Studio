/** Signed preview URLs are owner-scoped and only issued for completed uploads. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import type { Db, Queues, Storage } from '../common/common';
import { AssetsController } from './assets.controller';

const asset = { id: 'a1', ownerId: 'u1', confirmed: true, storageKey: 'u1/p1/x.jpg' };
const db = {
  client: {
    asset: {
      findFirst: async ({ where }: { where: { id: string; ownerId: string; confirmed: boolean } }) =>
        where.id === asset.id && where.ownerId === asset.ownerId && where.confirmed === asset.confirmed ? asset : null,
    },
  },
} as unknown as Db;
const signed: { key: string; ttl: number }[] = [];
const storage = {
  client: {
    downloadUrl: async (key: string, ttl: number) => {
      signed.push({ key, ttl });
      return `https://minio.local/${key}?sig=1`;
    },
  },
} as unknown as Storage;
const ctrl = new AssetsController(db, storage, {} as Queues);

test('owner gets a short-lived signed URL', async () => {
  const r = await ctrl.url({ id: 'u1', email: 'a@b.c' }, 'a1');
  assert.equal(r.url, 'https://minio.local/u1/p1/x.jpg?sig=1');
  assert.deepEqual(signed.at(-1), { key: 'u1/p1/x.jpg', ttl: 600 });
});

test("another owner's asset id behaves like a missing one and signs nothing", async () => {
  const before = signed.length;
  await assert.rejects(ctrl.url({ id: 'u2', email: 'x@y.z' }, 'a1'), NotFoundException);
  await assert.rejects(ctrl.url({ id: 'u1', email: 'a@b.c' }, 'missing'), NotFoundException);
  assert.equal(signed.length, before);
});
