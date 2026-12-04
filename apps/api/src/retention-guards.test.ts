/** Phase 14 — retention side effects in the API: asset files are deleted, purged revisions are inert. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConflictException } from '@nestjs/common';
import { AssetsController } from './assets/assets.controller';
import type { Db, JobsService, Queues, Storage } from './common/common';
import { VideosController } from './videos/videos.controller';

const OWNER = { id: 'u1', email: 'a@b.c' };

test('deleting an asset removes the stored file before the row', async () => {
  const order: string[] = [];
  const db = {
    client: {
      asset: {
        findFirst: async () => ({ id: 'a1', ownerId: 'u1', storageKey: 'u1/p1/a.png', _count: { scenes: 0 } }),
        delete: async () => void order.push('row'),
      },
    },
  } as unknown as Db;
  const storage = { client: { delete: async (k: string) => void order.push(`object:${k}`) } } as unknown as Storage;
  await new AssetsController(db, storage, {} as Queues).remove(OWNER, 'a1');
  assert.deepEqual(order, ['object:u1/p1/a.png', 'row']);
});

test('if the file delete fails, the row is kept so the user can retry', async () => {
  let rowDeleted = false;
  const db = {
    client: {
      asset: {
        findFirst: async () => ({ id: 'a1', ownerId: 'u1', storageKey: 'k', _count: { scenes: 0 } }),
        delete: async () => void (rowDeleted = true),
      },
    },
  } as unknown as Db;
  const storage = { client: { delete: async () => Promise.reject(new Error('S3 down')) } } as unknown as Storage;
  await assert.rejects(new AssetsController(db, storage, {} as Queues).remove(OWNER, 'a1'), /S3 down/);
  assert.equal(rowDeleted, false);
});

test('a revision whose media was purged cannot be downloaded or approved', async () => {
  const purged = {
    id: 'v1',
    revision: 2,
    renderStatus: 'READY',
    checksum: 'sum',
    storageKey: null,
    mediaPurgedAt: new Date(),
    scenes: [],
    approvals: [],
    scriptVersionId: 'sv1',
  };
  let approvals = 0;
  const db = {
    client: {
      video: { findFirst: async () => purged },
      approval: { create: async () => void approvals++ },
    },
  } as unknown as Db;
  const ctrl = new VideosController(db, {} as JobsService, { client: {} } as unknown as Storage);
  await assert.rejects(ctrl.download(OWNER, 'v1'), (e: unknown) => e instanceof ConflictException && /retention/.test(e.message));
  await assert.rejects(ctrl.approve(OWNER, 'v1', 2, {}), (e: unknown) => e instanceof ConflictException && /retention/.test(e.message));
  assert.equal(approvals, 0);
});
