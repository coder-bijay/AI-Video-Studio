/** Phase 4 — chat attachments are owner-scoped like every other asset reference. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import { CreateContentItemSchema, PatchContentItemSchema } from '@avs/validation';
import type { Db, JobsService } from '../common/common';
import { ContentController } from './content.controller';

const MINE = new Set(['a1', 'a2', 'doc']);
const TYPES: Record<string, string> = { a1: 'IMAGE', a2: 'VIDEO', doc: 'SUBTITLE' };
type AssetWhere = { id: { in: string[] }; ownerId: string; confirmed: boolean; type?: { in: string[] } };
function setup() {
  const created: Record<string, unknown>[] = [];
  const updated: Record<string, unknown>[] = [];
  const client = {
    project: {
      findFirst: async ({ where }: { where: { id: string; ownerId: string } }) =>
        where.id === 'p1' && where.ownerId === 'u1' ? { id: 'p1', languages: ['en'] } : null,
    },
    asset: {
      count: async ({ where }: { where: AssetWhere }) => (where.ownerId === 'u1' && where.confirmed ? where.id.in.filter((i) => MINE.has(i)).length : 0),
      findMany: async ({ where }: { where: AssetWhere }) =>
        where.ownerId === 'u1' && where.confirmed
          ? where.id.in.filter((i) => MINE.has(i) && (!where.type || where.type.in.includes(TYPES[i]!))).map((id) => ({ id }))
          : [],
    },
    contentItem: {
      create: async ({ data }: { data: Record<string, unknown> }) => (created.push(data), { id: 'ci1' }),
      findFirst: async ({ where }: { where: { id: string; project: { ownerId: string } } }) =>
        where.id === 'ci1' && where.project.ownerId === 'u1' ? { id: 'ci1', projectId: 'p1' } : null,
      update: async ({ data }: { data: Record<string, unknown> }) => (updated.push(data), { id: 'ci1', ...data }),
    },
  };
  const jobs = { start: async () => ({ jobId: 'j1', status: 'QUEUED' }) } as unknown as JobsService;
  return { ctrl: new ContentController({ client } as unknown as Db, jobs), created, updated };
}
const body = (ids: string[]) => CreateContentItemSchema.parse({ prompt: 'Explain how volcanoes erupt', attachmentAssetIds: ids });

test('own confirmed attachments are stored (deduplicated)', async () => {
  const { ctrl, created } = setup();
  await ctrl.create({ id: 'u1', email: 'a@b.c' }, 'p1', body(['a1', 'a2', 'a1']));
  assert.match(JSON.stringify(created[0]), /"assetIds":\["a1","a2"\]/);
});

test("another owner's or an unknown attachment is refused and no item is created", async () => {
  const { ctrl, created } = setup();
  await assert.rejects(ctrl.create({ id: 'u1', email: 'a@b.c' }, 'p1', body(['a1', 'theirs'])), NotFoundException);
  assert.equal(created.length, 0);
});

test('photos and videos among the attachments become the idea media, in order', async () => {
  const { ctrl, created } = setup();
  await ctrl.create({ id: 'u1', email: 'a@b.c' }, 'p1', body(['a2', 'doc', 'a1']));
  assert.deepEqual(created[0]!.mediaAssetIds, ['a2', 'a1']);
});

test('the media list can be replaced with own photos/videos only', async () => {
  const { ctrl, updated } = setup();
  await ctrl.update({ id: 'u1', email: 'a@b.c' }, 'ci1', PatchContentItemSchema.parse({ mediaAssetIds: ['a1', 'a2', 'a1'] }));
  assert.deepEqual(updated[0]!.mediaAssetIds, ['a1', 'a2']);
  for (const bad of [['theirs'], ['doc'], ['a1', 'nope']]) {
    await assert.rejects(ctrl.update({ id: 'u1', email: 'a@b.c' }, 'ci1', PatchContentItemSchema.parse({ mediaAssetIds: bad })), NotFoundException);
  }
  await assert.rejects(ctrl.update({ id: 'u2', email: 'x@y.z' }, 'ci1', PatchContentItemSchema.parse({ mediaAssetIds: [] })), NotFoundException);
  assert.equal(updated.length, 1);
});
