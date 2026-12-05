/** Home page numbers: videos per stage are owner-scoped and match the library's status filters. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db, Queues } from '../common/common';
import { DashboardController } from './dashboard.controller';

type OwnerWhere = { project?: { ownerId: string }; ownerId?: string; socialAccount?: { ownerId: string } };

test('stage counts only include the caller’s videos', async () => {
  const items = [
    { status: 'VERIFYING', owner: 'u1' },
    { status: 'VERIFYING', owner: 'u1' },
    { status: 'IN_REVIEW', owner: 'u1' },
    { status: 'IN_REVIEW', owner: 'u2' },
  ];
  const seen: OwnerWhere[] = [];
  const none = async () => [];
  const client = {
    project: { findMany: none },
    contentItem: {
      findMany: none,
      groupBy: async ({ where }: { where: OwnerWhere }) => {
        seen.push(where);
        const mine = items.filter((i) => i.owner === where.project?.ownerId);
        return [...new Set(mine.map((i) => i.status))].map((status) => ({ status, _count: mine.filter((i) => i.status === status).length }));
      },
    },
    factClaim: { count: async () => 0 },
    video: { count: async () => 0 },
    generationJob: { groupBy: none, findMany: none },
    publishJob: { groupBy: none },
    usageEvent: { aggregate: async () => ({ _sum: { costUsd: null }, _count: 0 }) },
  };
  const ctrl = new DashboardController({ client } as unknown as Db, {} as Queues);
  const r = await ctrl.summary({ id: 'u1', email: 'a@b.c' });
  assert.deepEqual(r.stages, { VERIFYING: 2, IN_REVIEW: 1 });
  assert.deepEqual(seen, [{ project: { ownerId: 'u1' } }]);
  const other = await ctrl.summary({ id: 'u3', email: 'x@y.z' });
  assert.deepEqual(other.stages, {});
});
