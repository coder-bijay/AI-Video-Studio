/** Auto mode: needs the safety attestation, records the choice, and can be resumed or turned off. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { CreateContentItemSchema, StartAutopilotSchema } from '@avs/validation';
import type { Db, JobsService } from '../common/common';
import { ContentController } from './content.controller';

const U = { id: 'u1', email: 'a@b.c' };
function setup(status = 'SCRIPTED') {
  const created: Record<string, unknown>[] = [];
  const updated: Record<string, unknown>[] = [];
  const started: unknown[][] = [];
  const client = {
    project: { findFirst: async ({ where }: { where: { id: string; ownerId: string } }) => (where.ownerId === 'u1' ? { id: 'p1', languages: ['en'] } : null) },
    asset: { count: async () => 0, findMany: async () => [] },
    contentItem: {
      create: async ({ data }: { data: Record<string, unknown> }) => (created.push(data), { id: 'ci1', ...data }),
      findFirst: async ({ where }: { where: { project: { ownerId: string } } }) =>
        where.project.ownerId === 'u1' ? { id: 'ci1', projectId: 'p1', status } : null,
      update: async ({ data }: { data: Record<string, unknown> }) => (updated.push(data), { id: 'ci1', ...data }),
    },
    auditEvent: { create: async () => ({}) },
  };
  const jobs = { start: async (...a: unknown[]) => (started.push(a), { jobId: 'j1', status: 'QUEUED' }) } as unknown as JobsService;
  return { ctrl: new ContentController({ client } as unknown as Db, jobs), created, updated, started };
}

test('auto mode without the safety confirmation is refused by validation', () => {
  assert.equal(CreateContentItemSchema.safeParse({ prompt: 'Lions for kids', mode: 'AUTO' }).success, false);
  assert.equal(StartAutopilotSchema.safeParse({}).success, false);
  assert.equal(CreateContentItemSchema.parse({ prompt: 'Lions for kids' }).mode, 'MANUAL');
});

test('creating in auto mode stores the mode, the post choice and the attestation', async () => {
  const { ctrl, created, started } = setup();
  await ctrl.create(U, 'p1', CreateContentItemSchema.parse({ prompt: 'Lions for kids', mode: 'AUTO', autoPost: true, safetyConfirmed: true }));
  assert.deepEqual([created[0]!.mode, created[0]!.autoPost, created[0]!.safetyChecked], ['AUTO', true, true]);
  assert.equal(started[0]![2], 'classify');

  const manual = setup();
  await manual.ctrl.create(U, 'p1', CreateContentItemSchema.parse({ prompt: 'Lions for kids', autoPost: true, safetyConfirmed: true }));
  assert.deepEqual(
    [manual.created[0]!.mode, manual.created[0]!.autoPost, manual.created[0]!.safetyChecked],
    ['MANUAL', false, false],
    'manual mode ignores auto settings',
  );
});

test('resuming clears the stop and asks the autopilot for the next step', async () => {
  const { ctrl, updated, started } = setup();
  await ctrl.startAutopilot(U, 'ci1', StartAutopilotSchema.parse({ safetyConfirmed: true, autoPost: false }));
  assert.deepEqual(updated[0], { mode: 'AUTO', autoStage: null, autoError: null, safetyChecked: true, autoPost: false });
  assert.deepEqual(started[0]!.slice(1, 4), ['AUTOPILOT', 'autopilot', { type: 'ContentItem', id: 'ci1' }]);
});

test('an approved video has nothing left for auto mode; another owner gets 404', async () => {
  const done = setup('APPROVED');
  await assert.rejects(done.ctrl.startAutopilot(U, 'ci1', { safetyConfirmed: true }), ConflictException);
  assert.equal(done.started.length, 0);
  await assert.rejects(setup().ctrl.startAutopilot({ id: 'u2', email: 'x@y.z' }, 'ci1', { safetyConfirmed: true }), NotFoundException);
});

test('turning auto mode off goes back to manual', async () => {
  const { ctrl, updated } = setup();
  await ctrl.stopAutopilot(U, 'ci1');
  assert.deepEqual(updated[0], { mode: 'MANUAL', autoStage: null, autoError: null });
});
