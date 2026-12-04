/** Phase 14 — the preview player's captions come from the revision's own subtitle asset, owner-scoped. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import type { Db, JobsService, Storage } from '../common/common';
import { VideosController } from './videos.controller';

const OWNER = { id: 'u1', email: 'a@b.c' };
type Where = { ownerId: string; type: string; confirmed: boolean; AND: { generation: { path: string[]; equals: unknown } }[] };

function setup(video: Record<string, unknown> | null, files: Record<string, string> = { 'u1/p/s.vtt': 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHi\n' }) {
  const seen: Where[] = [];
  const subs = [{ ownerId: 'u1', storageKey: 'u1/p/s.vtt', tags: ['ne'], generation: { videoId: 'v1', revision: 2 } }];
  const client = {
    video: { findFirst: async (q: { where: { id: string } }) => (video && q.where.id === video.id ? video : null) },
    asset: {
      findFirst: async ({ where }: { where: Where }) => {
        seen.push(where);
        const want = Object.fromEntries(where.AND.map((c) => [c.generation.path[0], c.generation.equals]));
        return subs.find((s) => s.ownerId === where.ownerId && s.generation.videoId === want.videoId && s.generation.revision === want.revision) ?? null;
      },
    },
  };
  const storage = { client: { getBuffer: async (k: string) => Buffer.from(files[k] ?? '') } } as unknown as Storage;
  return { ctrl: new VideosController({ client } as unknown as Db, {} as JobsService, storage), seen };
}

test('returns the WebVTT and language of this exact revision', async () => {
  const { ctrl, seen } = setup({ id: 'v1', revision: 2, storageKey: 'u1/p/v.mp4', mediaPurgedAt: null });
  const r = await ctrl.captions(OWNER, 'v1');
  assert.equal(r.language, 'ne');
  assert.match(r.vtt, /^WEBVTT/);
  assert.equal(seen[0]!.ownerId, 'u1');
  assert.equal(seen[0]!.type, 'SUBTITLE');
});

test("another revision's captions, a purged or unrendered revision, and another owner's video are 404", async () => {
  await assert.rejects(setup({ id: 'v1', revision: 3, storageKey: 'k', mediaPurgedAt: null }).ctrl.captions(OWNER, 'v1'), NotFoundException);
  await assert.rejects(setup({ id: 'v1', revision: 2, storageKey: 'k', mediaPurgedAt: new Date() }).ctrl.captions(OWNER, 'v1'), NotFoundException);
  await assert.rejects(setup({ id: 'v1', revision: 2, storageKey: null, mediaPurgedAt: null }).ctrl.captions(OWNER, 'v1'), NotFoundException);
  await assert.rejects(setup(null).ctrl.captions(OWNER, 'v1'), NotFoundException);
});

test('a stored file that is not WebVTT is never passed to the player', async () => {
  const { ctrl } = setup({ id: 'v1', revision: 2, storageKey: 'k', mediaPurgedAt: null }, { 'u1/p/s.vtt': '<script>alert(1)</script>' });
  await assert.rejects(ctrl.captions(OWNER, 'v1'), NotFoundException);
});
