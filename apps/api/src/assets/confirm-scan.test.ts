/** Phase 14 — with MALWARE_SCAN=clamav an upload is unusable until the worker finds it clean. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { Db, Queues, Storage } from '../common/common';
import { AssetsController } from './assets.controller';

const OWNER = { id: 'u1', email: 'a@b.c' };
const SUM = 'a'.repeat(64);

function setup(mode: 'off' | 'clamav', queueDown = false) {
  const asset: Record<string, unknown> = { id: 'a1', ownerId: 'u1', confirmed: false, scanStatus: 'NOT_SCANNED', checksum: '' };
  const enqueued: unknown[] = [];
  const client = {
    asset: {
      findFirst: async ({ where }: { where: { id: string; ownerId: string } }) => (where.id === 'a1' && where.ownerId === 'u1' ? { ...asset } : null),
      update: async ({ data }: { data: Record<string, unknown> }) => Object.assign(asset, data),
    },
  };
  const queues = {
    client: {
      enqueueAssetScan: async (p: unknown) => {
        if (queueDown) throw new Error('ECONNREFUSED');
        enqueued.push(p);
      },
    },
  } as unknown as Queues;
  const ctrl = new AssetsController({ client } as unknown as Db, {} as Storage, queues);
  ctrl.scanMode = mode;
  return { ctrl, asset, enqueued };
}

test('scanning off: confirm makes the asset usable at once (unchanged behaviour)', async () => {
  const { ctrl, asset, enqueued } = setup('off');
  await ctrl.confirm(OWNER, { assetId: 'a1', checksum: SUM });
  assert.equal(asset.confirmed, true);
  assert.equal(asset.scanStatus, 'NOT_SCANNED');
  assert.equal(enqueued.length, 0);
});

test('scanning on: confirm records the checksum, marks PENDING, stays unusable and queues a scan with ids only', async () => {
  const { ctrl, asset, enqueued } = setup('clamav');
  await ctrl.confirm(OWNER, { assetId: 'a1', checksum: SUM });
  assert.equal(asset.confirmed, false);
  assert.equal(asset.scanStatus, 'PENDING');
  assert.equal(asset.checksum, SUM);
  assert.equal(enqueued.length, 1);
  assert.deepEqual(Object.keys(enqueued[0] as object).sort(), ['assetId', 'correlationId', 'ownerId', 'schemaVersion']);
  await assert.rejects(ctrl.confirm(OWNER, { assetId: 'a1', checksum: SUM }), BadRequestException, 'no second confirm while pending');
});

test('scanning on and the queue is down: 503 and the asset can be confirmed again later', async () => {
  const { ctrl, asset } = setup('clamav', true);
  await assert.rejects(ctrl.confirm(OWNER, { assetId: 'a1', checksum: SUM }), ServiceUnavailableException);
  assert.equal(asset.scanStatus, 'NOT_SCANNED');
  assert.equal(asset.confirmed, false);
});
