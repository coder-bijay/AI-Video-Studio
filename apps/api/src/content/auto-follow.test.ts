/** Auto mode carries on after the owner edits a step; manual items and other owners are untouched. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PrismaClient } from '@avs/database';
import { continueAuto } from './auto-follow';

function fake(items: { id: string; ownerId: string; mode: 'AUTO' | 'MANUAL' }[]) {
  const updates: Record<string, unknown>[] = [];
  const started: unknown[][] = [];
  const db = {
    contentItem: {
      updateMany: async ({ where, data }: { where: { id: string; mode: string; project: { ownerId: string } }; data: Record<string, unknown> }) => {
        const hit = items.filter((i) => i.id === where.id && i.mode === where.mode && i.ownerId === where.project.ownerId);
        if (hit.length) updates.push(data);
        return { count: hit.length };
      },
    },
  } as unknown as PrismaClient;
  const jobs = { start: async (...a: unknown[]) => (started.push(a), { jobId: 'j', status: 'QUEUED' as const }) };
  return { db, jobs, updates, started };
}

test('an auto item continues from the edited step, with its stop cleared', async () => {
  const f = fake([{ id: 'i1', ownerId: 'u1', mode: 'AUTO' }]);
  assert.equal(await continueAuto(f.db, f.jobs, 'u1', 'i1', { status: 'SCRIPTED' }), true);
  assert.deepEqual(f.updates[0], { status: 'SCRIPTED', autoStage: null, autoError: null });
  assert.deepEqual(f.started[0]!.slice(0, 4), ['u1', 'AUTOPILOT', 'autopilot', { type: 'ContentItem', id: 'i1' }]);
});

test('manual items and other owners: nothing changes, nothing starts', async () => {
  const f = fake([
    { id: 'i1', ownerId: 'u1', mode: 'MANUAL' },
    { id: 'i2', ownerId: 'u1', mode: 'AUTO' },
  ]);
  assert.equal(await continueAuto(f.db, f.jobs, 'u1', 'i1'), false);
  assert.equal(await continueAuto(f.db, f.jobs, 'u2', 'i2'), false);
  assert.equal(f.started.length + f.updates.length, 0);
});
