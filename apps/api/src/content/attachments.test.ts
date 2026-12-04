/** Phase 4 — chat attachments are owner-scoped like every other asset reference. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import { CreateContentItemSchema } from '@avs/validation';
import type { Db, JobsService } from '../common/common';
import { ContentController } from './content.controller';

const MINE = new Set(['a1', 'a2']);
function setup() {
  const created: Record<string, unknown>[] = [];
  const client = {
    project: {
      findFirst: async ({ where }: { where: { id: string; ownerId: string } }) =>
        where.id === 'p1' && where.ownerId === 'u1' ? { id: 'p1', languages: ['en'] } : null,
    },
    asset: {
      count: async ({ where }: { where: { id: { in: string[] }; ownerId: string; confirmed: boolean } }) =>
        where.ownerId === 'u1' && where.confirmed ? where.id.in.filter((i) => MINE.has(i)).length : 0,
    },
    contentItem: { create: async ({ data }: { data: Record<string, unknown> }) => (created.push(data), { id: 'ci1' }) },
  };
  const jobs = { start: async () => ({ jobId: 'j1', status: 'QUEUED' }) } as unknown as JobsService;
  return { ctrl: new ContentController({ client } as unknown as Db, jobs), created };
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
