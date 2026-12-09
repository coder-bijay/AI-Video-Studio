/**
 * Auto mode never waits forever at the fact check (against a real Postgres; runs only when
 * TEST_DATABASE_URL is set): a failed fact check stops or retries with a reason, a resume checks the
 * facts again, and the every-minute sweep releases steps whose worker died and wakes items a missed
 * message left waiting.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { PrismaClient } from '@avs/database';
import { LOST_STEP, runAutopilot, STALE_JOB_MS, sweepAutopilot, VERIFY_AGAIN, type SweepDeps } from './autopilot';

const url = process.env.TEST_DATABASE_URL;

describe('auto mode does not stall at the fact check', { skip: url ? false : 'TEST_DATABASE_URL not set' }, () => {
  let db: PrismaClient;
  let userId = '';
  const started: { name: string; extra: unknown }[] = [];
  const retries: number[] = [];
  const alive = new Set<string>();
  let deps: SweepDeps;

  before(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    userId = (await db.user.create({ data: { email: `stall-${randomBytes(6).toString('hex')}@example.test`, passwordHash: 'x' } })).id;
    deps = {
      db,
      async start(name, _type, _ownerId, _entity, extra) {
        started.push({ name, extra });
      },
      async scheduleRetry(ownerId, itemId, delayMs) {
        retries.push(delayMs);
        await db.generationJob.create({
          data: { ownerId, type: 'AUTOPILOT', entityType: 'ContentItem', entityId: itemId, correlationId: 'r', provider: 'auto-retry' },
        });
      },
      async queueState(_type, jobId) {
        return alive.has(jobId) ? 'alive' : 'gone';
      },
    };
  });
  after(async () => {
    if (userId) await db.user.delete({ where: { id: userId } });
    await db?.$disconnect();
  });
  beforeEach(async () => {
    started.splice(0);
    retries.splice(0);
    alive.clear();
    // Each test starts with no items of this owner, so the sweep sees only its own.
    await db.project.deleteMany({ where: { ownerId: userId } });
    await db.generationJob.deleteMany({ where: { ownerId: userId } });
  });

  async function verifying(autoStage: string | null = 'research') {
    const project = await db.project.create({ data: { ownerId: userId, name: `P-${randomBytes(3).toString('hex')}` } });
    const item = await db.contentItem.create({
      data: {
        projectId: project.id,
        prompt: 'KTM 250 Adventure',
        status: 'VERIFYING',
        mode: 'AUTO',
        contentType: 'FACTUAL',
        safetyChecked: true,
        factCheck: true,
        autoStage,
      },
    });
    const report = await db.researchReport.create({ data: { contentItemId: item.id, status: 'AWAITING_REVIEW' } });
    return { item, report };
  }
  const job = (type: 'RESEARCH' | 'VERIFY', entityId: string, status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED', error?: string) =>
    db.generationJob.create({ data: { ownerId: userId, type, entityType: 'ResearchReport', entityId, correlationId: 'c', status, error } });
  const backed = (reportId: string, text: string) =>
    db.factClaim.create({
      data: { reportId, text, normalizedText: `${text}-${randomBytes(3).toString('hex')}`, type: 'FACTUAL', status: 'VERIFIED', mandatory: true },
    });
  const row = (id: string) => db.contentItem.findUniqueOrThrow({ where: { id } });

  test('a fact check that failed for good stops auto mode with the reason', async () => {
    const { item, report } = await verifying();
    await job('VERIFY', report.id, 'FAILED', 'Report is finalized; start a new research run');
    const r = await runAutopilot(item.id, deps);
    assert.equal(r.action, 'stopped');
    const it = await row(item.id);
    assert.equal(it.autoStage, 'stopped');
    assert.match(it.autoError ?? '', /^Checking the facts did not finish: Report is finalized/);
    assert.deepEqual(retries, [], 'not a passing failure: the owner decides');
  });

  test('a passing failure (the worker died) is retried by itself, then the facts are checked again', async () => {
    const { item, report } = await verifying();
    await job('VERIFY', report.id, 'FAILED', LOST_STEP);
    assert.equal((await runAutopilot(item.id, deps)).action, 'stopped');
    assert.deepEqual(retries, [2 * 60_000], 'retried in about 2 minutes');
    assert.match((await row(item.id)).autoError ?? '', /tries again by itself/);

    // The scheduled retry resumes the stop and runs the fact check again, once.
    assert.deepEqual(await runAutopilot(item.id, deps, { retry: true }), { action: 'verify', id: report.id });
    assert.deepEqual(started, [{ name: 'verify', extra: { reportId: report.id } }]);
    assert.equal((await row(item.id)).autoStage, VERIFY_AGAIN);
    assert.deepEqual(await runAutopilot(item.id, deps), { action: 'stopped', reason: (await row(item.id)).autoError! }, 'the old failure is not re-run twice');
  });

  test('the owner pressing Continue after a failed fact check runs it again', async () => {
    const { item, report } = await verifying(null); // what "Continue automatically" leaves
    await job('VERIFY', report.id, 'FAILED', 'boom');
    assert.deepEqual(await runAutopilot(item.id, deps), { action: 'verify', id: report.id });
    assert.equal(started.length, 1);
  });

  test('sweep: a step whose worker died is released, and auto mode says why', async () => {
    const { item, report } = await verifying();
    const lost = await job('VERIFY', report.id, 'RUNNING');
    const old = new Date(Date.now() - STALE_JOB_MS - 60_000);
    await db.$executeRaw`UPDATE "GenerationJob" SET "updatedAt" = ${old} WHERE id = ${lost.id}`;

    const r = await sweepAutopilot(deps, new Date(), 100, userId);
    assert.equal(r.released, 1);
    const j = await db.generationJob.findUniqueOrThrow({ where: { id: lost.id } });
    assert.equal(j.status, 'FAILED');
    assert.equal(j.error, LOST_STEP);
    const it = await row(item.id);
    assert.equal(it.autoStage, 'stopped', 'the same sweep woke the item, which stopped with the reason');
    assert.match(it.autoError ?? '', /Checking the facts did not finish: The step stopped without finishing/);
    assert.equal(retries.length, 1, 'and it retries by itself');
  });

  test('sweep: a slow step the queue still holds is left alone', async () => {
    const { item, report } = await verifying();
    const slow = await job('VERIFY', report.id, 'QUEUED');
    alive.add(slow.id);
    const old = new Date(Date.now() - STALE_JOB_MS - 60_000);
    await db.$executeRaw`UPDATE "GenerationJob" SET "updatedAt" = ${old} WHERE id = ${slow.id}`;
    const r = await sweepAutopilot(deps, new Date(), 100, userId);
    assert.equal(r.released, 0);
    assert.equal((await db.generationJob.findUniqueOrThrow({ where: { id: slow.id } })).status, 'QUEUED');
    assert.equal((await row(item.id)).autoStage, 'research', 'still waiting, not stopped');
  });

  test('sweep: lost research sends the idea back a step with the report failed', async () => {
    const { item, report } = await verifying();
    await db.contentItem.update({ where: { id: item.id }, data: { status: 'RESEARCHING' } });
    await db.researchReport.update({ where: { id: report.id }, data: { status: 'RUNNING' } });
    const lost = await job('RESEARCH', report.id, 'RUNNING');
    const old = new Date(Date.now() - STALE_JOB_MS - 60_000);
    await db.$executeRaw`UPDATE "GenerationJob" SET "updatedAt" = ${old} WHERE id = ${lost.id}`;
    await sweepAutopilot(deps, new Date(), 100, userId);
    assert.equal((await db.researchReport.findUniqueOrThrow({ where: { id: report.id } })).status, 'FAILED');
    const it = await row(item.id);
    assert.equal(it.status, 'CLASSIFIED');
    assert.match(it.autoError ?? '', /^Research did not finish/);
  });

  test('sweep: an item a missed message left waiting moves on (fact check ended before research was recorded)', async () => {
    const { item, report } = await verifying();
    await backed(report.id, 'KTM 250 Adventure has a 249.07 cc engine');
    await backed(report.id, 'KTM 250 Adventure makes 31 PS');
    const research = await job('RESEARCH', report.id, 'RUNNING');
    await job('VERIFY', report.id, 'COMPLETED');
    // The fact check's wake-up came while research still showed as running: auto mode waited.
    assert.deepEqual(await runAutopilot(item.id, deps), { action: 'waiting' });
    await db.generationJob.update({ where: { id: research.id }, data: { status: 'COMPLETED' } });

    const r = await sweepAutopilot(deps, new Date(), 100, userId);
    assert.equal(r.advanced, 1);
    assert.equal(started[0]?.name, 'script');
    assert.equal((await row(item.id)).status, 'READY_FOR_SCRIPT');
  });

  test('sweep: paused items and items at review are not touched', async () => {
    const { item } = await verifying('stopped');
    const review = await verifying();
    await db.contentItem.update({ where: { id: review.item.id }, data: { status: 'IN_REVIEW' } });
    const r = await sweepAutopilot(deps, new Date(), 100, userId);
    assert.deepEqual([r.advanced, started.length], [0, 0]);
    assert.equal((await row(item.id)).autoStage, 'stopped');
    assert.equal((await row(review.item.id)).autoStage, 'research');
  });
});
