/** Phase 12 — hashtag suggestions and the export package (approved revision only, owner-scoped). */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { Db, Storage } from '../common/common';
import { ExportController, fileSlug } from './export.controller';

const OWNER = { id: 'u1', email: 'a@b.c' };
const OTHER = { id: 'u2', email: 'x@y.z' };
type VideoWhere = { id: string; scriptVersion: { script: { contentItem: { project: { ownerId: string } } } } };

function setup(over: Record<string, unknown> = {}) {
  const video = {
    id: 'v1',
    revision: 2,
    checksum: 'sum2',
    storageKey: 'u1/p/v.mp4',
    mediaPurgedAt: null,
    durationSec: 30,
    scenes: [{ assetId: 'ccby' }, { assetId: 'theirs' }, { assetId: null }],
    approvals: [{ revision: 2, checksum: 'sum2', decision: 'APPROVED' }],
    scriptVersion: {
      scriptId: 's1',
      content: { title: 'Why Cats Purr?', metadata: { description: 'Purring explained.', hashtags: ['#CatFacts', 'purring'] } },
    },
    ...over,
  };
  const signed: { key: string; filename?: string }[] = [];
  const assetsSeen: unknown[] = [];
  const assets = [
    { id: 'ccby', ownerId: 'u1', generation: { stock: { attribution: '“Cat” by A, CC BY 2.0', attributionRequired: true } } },
    { id: 'theirs', ownerId: 'u2', generation: { stock: { attribution: 'THEIRS', attributionRequired: true } } },
  ];
  const client = {
    video: {
      findFirst: async ({ where }: { where: VideoWhere }) =>
        where.id === video.id && where.scriptVersion.script.contentItem.project.ownerId === 'u1' ? video : null,
    },
    script: {
      findUnique: async () => ({
        contentItem: { topic: 'Why cats purr', prompt: 'p', category: 'ANIMALS_NATURE', project: { category: 'OTHER', settings: { hashtags: ['#MyCats'] } } },
      }),
    },
    asset: {
      findMany: async ({ where }: { where: { id: { in: string[] }; ownerId: string } }) => {
        assetsSeen.push(where);
        return assets.filter((a) => where.id.in.includes(a.id) && a.ownerId === where.ownerId);
      },
    },
  };
  const storage = {
    client: {
      downloadUrl: async (key: string, _exp: number, opts: { filename?: string } = {}) => {
        signed.push({ key, ...opts });
        return `https://s3.test/${key}?sig`;
      },
    },
  } as unknown as Storage;
  return { ctrl: new ExportController({ client } as unknown as Db, storage), signed, assetsSeen };
}

test('hashtags: one suggestion per platform, project tags first, within each limit', async () => {
  const all = await setup().ctrl.hashtags(OWNER, 'v1');
  assert.deepEqual(
    all.map((s) => s.platform),
    ['YOUTUBE', 'INSTAGRAM', 'TIKTOK'],
  );
  for (const s of all) {
    assert.equal(s.hashtags[0], '#mycats');
    assert.ok(s.hashtags.includes('#catfacts'));
    assert.ok(s.hashtags.length <= s.recommended);
  }
  const [tt] = await setup().ctrl.hashtags(OWNER, 'v1', 'tiktok');
  assert.equal(tt!.platform, 'TIKTOK');
  await assert.rejects(setup().ctrl.hashtags(OWNER, 'v1', 'myspace'), BadRequestException);
});

test('export: approved revision gives a named download and ready captions with credits', async () => {
  const { ctrl, signed, assetsSeen } = setup();
  const r = await ctrl.export(OWNER, 'v1');
  assert.equal(r.filename, 'why-cats-purr-rev2.mp4');
  assert.deepEqual(signed, [{ key: 'u1/p/v.mp4', filename: 'why-cats-purr-rev2.mp4' }]);
  assert.match(r.description, /Credits:\n- “Cat” by A, CC BY 2\.0/);
  assert.ok(!r.description.includes('THEIRS'), "another owner's asset adds no credit");
  assert.equal((assetsSeen[0] as { ownerId: string }).ownerId, 'u1');
  const ig = r.platforms.find((p) => p.platform === 'INSTAGRAM')!;
  assert.ok(ig.caption.startsWith('Purring explained.'));
  assert.ok(ig.caption.endsWith(ig.hashtags.join(' ')));
});

test('export: unapproved, rejected, stale-checksum or purged revisions are refused', async () => {
  await assert.rejects(setup({ approvals: [] }).ctrl.export(OWNER, 'v1'), ConflictException);
  await assert.rejects(setup({ approvals: [{ revision: 2, checksum: 'sum2', decision: 'REJECTED' }] }).ctrl.export(OWNER, 'v1'), ConflictException);
  // An approval for revision 1 never carries over to revision 2.
  await assert.rejects(setup({ approvals: [{ revision: 1, checksum: 'sum1', decision: 'APPROVED' }] }).ctrl.export(OWNER, 'v1'), ConflictException);
  await assert.rejects(setup({ approvals: [{ revision: 2, checksum: 'other', decision: 'APPROVED' }] }).ctrl.export(OWNER, 'v1'), ConflictException);
  await assert.rejects(setup({ mediaPurgedAt: new Date() }).ctrl.export(OWNER, 'v1'), ConflictException);
});

test("another owner's video is a 404 for both endpoints", async () => {
  await assert.rejects(setup().ctrl.export(OTHER, 'v1'), NotFoundException);
  await assert.rejects(setup().ctrl.hashtags(OTHER, 'v1'), NotFoundException);
});

test('file slugs are ASCII and never empty', () => {
  assert.equal(fileSlug('Café — 10 Facts!'), 'cafe-10-facts');
  assert.equal(fileSlug('बिरालो'), 'video');
});
