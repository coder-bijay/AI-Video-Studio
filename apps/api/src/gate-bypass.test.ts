/**
 * Phase 6 / Phase 10 safety tests against the real controllers with an in-memory DB stub:
 *  - a direct API call cannot generate a factual script while the gate is blocked
 *  - an approval for revision N does not let revision N+1 be published
 *  - another owner's ids are indistinguishable from missing ones
 */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { ScriptsController } from './scripts/scripts.controller';
import { PublishingController } from './publishing/publishing.controller';
import { GateService } from './verification/gate.service';
import type { Db, JobsService } from './common/common';

const OWNER = { id: 'u1', email: 'a@b.c' };

function fakeDb(state: { claimStatus: string; reportStatus: string; safety: boolean }) {
  const item = { id: 'ci1', projectId: 'p1', contentType: 'FACTUAL', safetyChecked: state.safety, languages: ['en'], project: { ownerId: 'u1' } };
  const client = {
    contentItem: {
      findFirst: async ({ where }: { where: { id: string; project: { ownerId: string } } }) =>
        where.id === 'ci1' && where.project.ownerId === 'u1' ? item : null,
      findUniqueOrThrow: async () => item,
    },
    researchReport: {
      findFirst: async () => ({
        id: 'r1',
        status: state.reportStatus,
        snapshotId: state.reportStatus === 'FINALIZED' ? 's1' : null,
        claims: [
          {
            id: 'c1',
            text: 'Cats have 32 muscles in each ear',
            type: 'FACTUAL',
            status: state.claimStatus,
            mandatory: true,
            removed: false,
            riskLevel: 'LOW',
            reviews: [],
          },
        ],
      }),
    },
  };
  return { client } as unknown as Db;
}

const jobs = { start: async () => ({ jobId: 'j1', status: 'QUEUED' }) } as unknown as JobsService;

test('script generation is refused while a mandatory claim is unverified', async () => {
  const db = fakeDb({ claimStatus: 'UNVERIFIED', reportStatus: 'FINALIZED', safety: true });
  const ctrl = new ScriptsController(db, jobs, new GateService(db));
  await assert.rejects(ctrl.generate(OWNER, 'ci1', { language: 'en' }), ConflictException);
});

test('script generation is refused without a finalized snapshot', async () => {
  const db = fakeDb({ claimStatus: 'VERIFIED', reportStatus: 'AWAITING_REVIEW', safety: true });
  const ctrl = new ScriptsController(db, jobs, new GateService(db));
  await assert.rejects(ctrl.generate(OWNER, 'ci1', { language: 'en' }), ConflictException);
});

test('script generation is allowed once the gate passes', async () => {
  const db = fakeDb({ claimStatus: 'VERIFIED', reportStatus: 'FINALIZED', safety: true });
  const ctrl = new ScriptsController(db, jobs, new GateService(db));
  assert.deepEqual(await ctrl.generate(OWNER, 'ci1', { language: 'en' }), { jobId: 'j1', status: 'QUEUED' });
});

test("another owner's content item is not found", async () => {
  const db = fakeDb({ claimStatus: 'VERIFIED', reportStatus: 'FINALIZED', safety: true });
  const ctrl = new ScriptsController(db, jobs, new GateService(db));
  await assert.rejects(ctrl.generate({ id: 'intruder', email: 'x@y.z' }, 'ci1', { language: 'en' }), NotFoundException);
});

test('approval of revision 1 does not allow publishing revision 2', async () => {
  const video = { id: 'v2', revision: 2, checksum: 'new', approvals: [{ revision: 1, checksum: 'old', decision: 'APPROVED', createdAt: new Date() }] };
  const db = { client: { video: { findFirst: async () => video } } } as unknown as Db;
  const ctrl = new PublishingController(db, jobs);
  await assert.rejects(
    ctrl.publish(OWNER, 'v2', {
      platform: 'YOUTUBE',
      socialAccountId: 'a',
      title: 't',
      description: '',
      hashtags: [],
      privacy: 'private',
      format: null,
      confirm: true,
    }),
    (e: unknown) => e instanceof ConflictException && /not approved/.test(e.message),
  );
});

test('locking is judged as if the facts were locked: only real open items block it', async () => {
  const open = await new GateService(fakeDb({ claimStatus: 'UNVERIFIED', reportStatus: 'AWAITING_REVIEW', safety: true })).evaluate('ci1', {
    assumeFinalized: true,
  });
  assert.equal(open.allowed, false);
  assert.deepEqual(
    open.blockers.map((b) => b.kind),
    ['claim'],
  );
  const ready = await new GateService(fakeDb({ claimStatus: 'VERIFIED', reportStatus: 'AWAITING_REVIEW', safety: true })).evaluate('ci1', {
    assumeFinalized: true,
  });
  assert.equal(ready.allowed, true);
  // Without the flag the same report is still waiting to be locked.
  const unlocked = await new GateService(fakeDb({ claimStatus: 'VERIFIED', reportStatus: 'AWAITING_REVIEW', safety: true })).evaluate('ci1');
  assert.deepEqual(
    unlocked.blockers.map((b) => b.kind),
    ['lock'],
  );
});
