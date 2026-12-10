import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RetentionService } from '../src/operations/retention.service.js';
import { createTestApp, createUser, resetDb, type TestApp } from './helpers.js';

const DAY = 86_400_000;

/** P14-QA-03: retention removes what outlived its purpose and nothing still in use. */
describe('Retention sweep (e2e)', () => {
  let t: TestApp;
  let retention: RetentionService;
  let ownerId: string;
  const now = new Date('2026-12-08T12:00:00Z');
  const ago = (days: number) => new Date(now.getTime() - days * DAY);

  beforeAll(async () => {
    t = await createTestApp();
    retention = t.app.get(RetentionService);
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDb(t.prisma);
    t.storage.objects.clear();
    t.storage.deleted.length = 0;
    ownerId = (await createUser(t.prisma, 'owner@example.com')).id;
  });

  let n = 0;
  async function asset(status: 'PENDING_UPLOAD' | 'READY' | 'FAILED' | 'DELETED', at: Date) {
    const storageKey = `owners/${ownerId}/a${String(++n)}.png`;
    t.storage.upload(storageKey, new Uint8Array([1, 2, 3]), 'image/png');
    return t.prisma.asset.create({
      data: {
        ownerId,
        kind: 'IMAGE',
        origin: 'UPLOADED',
        status,
        storageKey,
        mimeType: 'image/png',
        title: 'x',
        license: 'owner',
        createdAt: at,
        updatedAt: at,
        deletedAt: status === 'DELETED' ? at : null,
      },
    });
  }

  it('removes expired OAuth states and long-ended logins, keeps live ones', async () => {
    const { id: projectId } = await t.prisma.project.create({
      data: { ownerId, name: 'P', category: 'ANIMALS_NATURE' },
    });
    const state = (hash: string, expiresAt: Date, usedAt: Date | null = null) =>
      t.prisma.oAuthState.create({
        data: {
          ownerId,
          projectId,
          platform: 'YOUTUBE',
          stateHash: hash,
          verifierEnc: 'v',
          redirectUri: 'http://localhost/cb',
          expiresAt,
          usedAt,
        },
      });
    await state('old', ago(2));
    await state('used', new Date(now.getTime() + 600_000), ago(3));
    await state('fresh', new Date(now.getTime() + 600_000));

    const session = (expiresAt: Date, revokedAt: Date | null = null) =>
      t.prisma.session.create({
        data: {
          userId: ownerId,
          expiresAt,
          revokedAt,
          refreshTokens: {
            create: { tokenHash: `h${String(++n)}`, expiresAt },
          },
        },
      });
    await session(ago(31));
    await session(new Date(now.getTime() + DAY), ago(40));
    const live = await session(new Date(now.getTime() + DAY));
    const recent = await session(ago(2)); // expired but inside the 30-day history window

    const r = await retention.run(now);
    expect(r.oauthStates).toBe(2);
    expect(r.sessions).toBe(2);
    expect((await t.prisma.oAuthState.findMany()).map((s) => s.stateHash)).toEqual(['fresh']);
    expect((await t.prisma.session.findMany()).map((s) => s.id).sort()).toEqual(
      [live.id, recent.id].sort(),
    );
    expect(await t.prisma.refreshToken.count()).toBe(2);
  });

  it('retires abandoned uploads and old failures, never assets in use', async () => {
    const abandoned = await asset('PENDING_UPLOAD', ago(2));
    const uploading = await asset('PENDING_UPLOAD', new Date(now.getTime() - 3_600_000));
    const oldFailed = await asset('FAILED', ago(8));
    const newFailed = await asset('FAILED', ago(1));
    const ready = await asset('READY', ago(100));
    // An old pending asset that a scene still points at must stay.
    const inUse = await asset('PENDING_UPLOAD', ago(5));
    const project = await t.prisma.project.create({
      data: { ownerId, name: 'P', category: 'ANIMALS_NATURE' },
    });
    const item = await t.prisma.contentItem.create({
      data: {
        ownerId,
        projectId: project.id,
        title: 'T',
        category: 'ANIMALS_NATURE',
        contentType: 'FICTIONAL',
      },
    });
    const script = await t.prisma.script.create({
      data: { ownerId, contentItemId: item.id, language: 'en', latestVersion: 1 },
    });
    const version = await t.prisma.scriptVersion.create({
      data: {
        ownerId,
        scriptId: script.id,
        version: 1,
        language: 'en',
        origin: 'GENERATED',
        content: {},
        contentHash: 'h',
        claimIds: [],
        durationSec: 30,
        notes: [],
      },
    });
    await t.prisma.mediaSelection.create({
      data: {
        ownerId,
        scriptVersionId: version.id,
        sceneIndex: 1,
        role: 'VISUAL',
        assetId: inUse.id,
      },
    });

    const r = await retention.run(now);
    expect(r.abandonedUploads).toBe(1);
    expect(r.failedAssets).toBe(1);

    const status = async (id: string) =>
      (await t.prisma.asset.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(abandoned.id)).toBe('DELETED');
    expect(await status(oldFailed.id)).toBe('DELETED');
    expect(await status(uploading.id)).toBe('PENDING_UPLOAD');
    expect(await status(newFailed.id)).toBe('FAILED');
    expect(await status(ready.id)).toBe('READY');
    expect(await status(inUse.id)).toBe('PENDING_UPLOAD');
    expect(t.storage.deleted.sort()).toEqual([abandoned.storageKey, oldFailed.storageKey].sort());

    // Idempotent: a second sweep finds nothing new.
    const again = await retention.run(now);
    expect(again).toEqual({
      oauthStates: 0,
      sessions: 0,
      abandonedUploads: 0,
      failedAssets: 0,
      purgedObjects: 0,
    });
  });

  it('purges objects of old tombstones once, keeping the row for provenance', async () => {
    const old = await asset('DELETED', ago(31));
    const recent = await asset('DELETED', ago(3));

    const r = await retention.run(now);
    expect(r.purgedObjects).toBe(1);
    expect(t.storage.objects.has(old.storageKey)).toBe(false);
    expect(t.storage.objects.has(recent.storageKey)).toBe(true);
    const row = await t.prisma.asset.findUniqueOrThrow({ where: { id: old.id } });
    expect(row.metadata).toMatchObject({ purgedAt: now.toISOString() });

    expect((await retention.run(now)).purgedObjects).toBe(0);
  });

  it('keeps an asset when its object cannot be deleted, and retries next time', async () => {
    const a = await asset('PENDING_UPLOAD', ago(2));
    const original = t.storage.delete.bind(t.storage);
    t.storage.delete = () => Promise.reject(new Error('storage down'));
    try {
      expect((await retention.run(now)).abandonedUploads).toBe(0);
      expect((await t.prisma.asset.findUniqueOrThrow({ where: { id: a.id } })).status).toBe(
        'PENDING_UPLOAD',
      );
    } finally {
      t.storage.delete = original;
    }
    expect((await retention.run(now)).abandonedUploads).toBe(1);
  });
});
