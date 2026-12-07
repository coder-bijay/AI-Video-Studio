/**
 * Auto mode against a real Postgres: each status starts the right next step exactly once, only
 * verified facts reach the script (the rest are left out, never approved), and it stops with a
 * plain reason when the owner is needed. Runs only when TEST_DATABASE_URL is set.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { PrismaClient } from '@avs/database';
import { DEEPER_RESEARCH, FRESH_RESEARCH, runAutopilot, stopOrRetry, type AutopilotDeps } from './autopilot';

const url = process.env.TEST_DATABASE_URL;

describe('auto mode on Postgres', { skip: url ? false : 'TEST_DATABASE_URL not set' }, () => {
  let db: PrismaClient;
  let userId = '';
  const started: { name: string; extra: unknown }[] = [];
  const retries: { itemId: string; delayMs: number }[] = [];
  let deps: AutopilotDeps;

  before(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    userId = (await db.user.create({ data: { email: `auto-${randomBytes(6).toString('hex')}@example.test`, passwordHash: 'x' } })).id;
    deps = {
      db,
      async start(name, _type, ownerId, _entity, extra) {
        assert.equal(ownerId, userId);
        started.push({ name, extra });
      },
      async scheduleRetry(ownerId, itemId, delayMs) {
        assert.equal(ownerId, userId);
        retries.push({ itemId, delayMs });
        // What the worker records, so the retry count sees it.
        await db.generationJob.create({
          data: { ownerId, type: 'AUTOPILOT', entityType: 'ContentItem', entityId: itemId, correlationId: 'r', provider: 'auto-retry' },
        });
      },
    };
  });
  after(async () => {
    if (userId) await db.user.delete({ where: { id: userId } });
    await db?.$disconnect();
  });

  type Status = 'DRAFT' | 'CLASSIFIED' | 'RESEARCHING' | 'VERIFYING' | 'READY_FOR_SCRIPT' | 'SCRIPTED' | 'PRODUCING' | 'IN_REVIEW';
  async function item(
    status: Status,
    over: {
      contentType?: 'FACTUAL' | 'FICTIONAL' | 'MIXED' | null;
      safetyChecked?: boolean;
      mode?: 'AUTO' | 'MANUAL';
      autoStage?: string;
      factCheck?: boolean;
    } = {},
  ) {
    const project = await db.project.create({ data: { ownerId: userId, name: `P-${randomBytes(3).toString('hex')}` } });
    return db.contentItem.create({
      data: {
        projectId: project.id,
        prompt: 'Lions for kids',
        status,
        mode: over.mode ?? 'AUTO',
        contentType: over.contentType === null ? null : (over.contentType ?? 'FACTUAL'),
        safetyChecked: over.safetyChecked ?? true,
        autoStage: over.autoStage ?? null,
        // These tests cover the fact-checked path unless they say otherwise.
        factCheck: over.factCheck ?? true,
      },
    });
  }
  async function claim(
    reportId: string,
    text: string,
    status: 'VERIFIED' | 'UNVERIFIED' | 'NEEDS_HUMAN_REVIEW' | 'CONTRADICTED',
    type: 'FACTUAL' | 'CREATIVE' = 'FACTUAL',
  ) {
    return db.factClaim.create({ data: { reportId, text, normalizedText: `${text}-${randomBytes(3).toString('hex')}`, type, status, mandatory: true } });
  }
  const reset = () => {
    started.splice(0);
    retries.splice(0);
  };

  test('manual items and stopped items are left alone', async () => {
    reset();
    const manual = await item('CLASSIFIED', { mode: 'MANUAL' });
    assert.deepEqual(await runAutopilot(manual.id, deps), { action: 'none' });
    const stopped = await item('CLASSIFIED');
    await db.contentItem.update({ where: { id: stopped.id }, data: { autoStage: 'stopped' } });
    assert.deepEqual(await runAutopilot(stopped.id, deps), { action: 'none' });
    assert.equal(started.length, 0);
  });

  test('classified factual idea → research starts once, even if kicked twice', async () => {
    reset();
    const i = await item('CLASSIFIED');
    const r = await runAutopilot(i.id, deps);
    assert.equal(r.action, 'research');
    assert.equal(started[0]!.name, 'research');
    assert.equal((await db.contentItem.findUniqueOrThrow({ where: { id: i.id } })).status, 'RESEARCHING');
    await db.contentItem.update({ where: { id: i.id }, data: { status: 'CLASSIFIED' } }); // simulate a racing duplicate kick
    assert.deepEqual(await runAutopilot(i.id, deps), { action: 'none' });
    assert.equal(started.length, 1);
  });

  test('fiction skips research and goes straight to the script', async () => {
    reset();
    const i = await item('CLASSIFIED', { contentType: 'FICTIONAL' });
    assert.equal((await runAutopilot(i.id, deps)).action, 'script');
    assert.deepEqual(
      started.map((s) => s.name),
      ['script'],
    );
  });

  test('without the safety attestation it stops and says what to do', async () => {
    reset();
    const i = await item('CLASSIFIED', { safetyChecked: false });
    const r = await runAutopilot(i.id, deps);
    assert.equal(r.action, 'stopped');
    const row = await db.contentItem.findUniqueOrThrow({ where: { id: i.id } });
    assert.equal(row.autoStage, 'stopped');
    assert.match(row.autoError ?? '', /safety review/);
    assert.equal(started.length, 0);
  });

  test('a draft waits while classification runs, then stops for the missing detail', async () => {
    reset();
    const i = await item('DRAFT');
    const job = await db.generationJob.create({
      data: { ownerId: userId, type: 'CLASSIFY', entityType: 'ContentItem', entityId: i.id, correlationId: 'c', status: 'RUNNING' },
    });
    assert.deepEqual(await runAutopilot(i.id, deps), { action: 'waiting' });
    await db.generationJob.update({ where: { id: job.id }, data: { status: 'COMPLETED' } });
    const r = await runAutopilot(i.id, deps);
    assert.equal(r.action, 'stopped');
    assert.match(r.action === 'stopped' ? r.reason : '', /more detail/);
  });

  test('after verification: verified facts are kept, the rest left out, facts locked, script started', async () => {
    reset();
    // The deeper round already ran for this item.
    const i = await item('VERIFYING', { autoStage: DEEPER_RESEARCH });
    const report = await db.researchReport.create({ data: { contentItemId: i.id, status: 'AWAITING_REVIEW' } });
    const ok = await claim(report.id, 'Lions live in prides', 'VERIFIED');
    const weak = await claim(report.id, 'Lions sleep 20 hours', 'UNVERIFIED');
    const human = await claim(report.id, 'Lions are endangered', 'NEEDS_HUMAN_REVIEW');
    const story = await claim(report.id, 'Leo the lion cub', 'VERIFIED', 'CREATIVE');
    await db.factClaim.update({ where: { id: story.id }, data: { status: 'NOT_APPLICABLE' } });

    const busy = await db.generationJob.create({
      data: { ownerId: userId, type: 'VERIFY', entityType: 'ResearchReport', entityId: report.id, correlationId: 'c', status: 'RUNNING' },
    });
    assert.deepEqual(await runAutopilot(i.id, deps), { action: 'waiting' }, 'waits while verification still runs');
    await db.generationJob.update({ where: { id: busy.id }, data: { status: 'COMPLETED' } });

    const r = await runAutopilot(i.id, deps);
    assert.equal(r.action, 'script');
    assert.deepEqual(started[0], { name: 'script', extra: { language: 'en', reportId: report.id } });

    const claims = await db.factClaim.findMany({ where: { reportId: report.id }, include: { reviews: true } });
    const by = (id: string) => claims.find((c) => c.id === id)!;
    assert.equal(by(ok.id).removed, false);
    assert.equal(by(ok.id).status, 'VERIFIED', 'kept as is');
    for (const c of [weak, human]) {
      assert.equal(by(c.id).removed, true, 'left out');
      assert.notEqual(by(c.id).status, 'VERIFIED', 'never approved');
      assert.equal(by(c.id).reviews[0]!.reviewerType, 'SYSTEM');
      assert.equal(by(c.id).reviews[0]!.decision, 'REMOVE');
    }
    const rep = await db.researchReport.findUniqueOrThrow({ where: { id: report.id } });
    assert.equal(rep.status, 'FINALIZED');
    assert.ok(rep.snapshotId);
    assert.equal((await db.contentItem.findUniqueOrThrow({ where: { id: i.id } })).status, 'READY_FOR_SCRIPT');
  });

  test('few facts backed → one deeper research round on the same report, never twice', async () => {
    reset();
    const i = await item('VERIFYING');
    const report = await db.researchReport.create({ data: { contentItemId: i.id, status: 'AWAITING_REVIEW' } });
    await claim(report.id, 'Lions live in prides', 'VERIFIED');
    await claim(report.id, 'Lions sleep 20 hours', 'UNVERIFIED');
    await claim(report.id, 'Lions roar 8 km', 'UNVERIFIED');
    assert.deepEqual(await runAutopilot(i.id, deps), { action: 'research', id: report.id });
    assert.deepEqual(started, [{ name: 'research', extra: { reportId: report.id, deeper: true } }]);
    assert.equal((await db.contentItem.findUniqueOrThrow({ where: { id: i.id } })).status, 'RESEARCHING');
    assert.equal((await db.researchReport.findUniqueOrThrow({ where: { id: report.id } })).status, 'PENDING');
    assert.deepEqual(await runAutopilot(i.id, deps), { action: 'waiting' }, 'a second kick waits for the running round');

    // The deeper round finished: whatever is still unbacked is left out, and the script starts.
    await db.researchReport.update({ where: { id: report.id }, data: { status: 'AWAITING_REVIEW' } });
    await db.contentItem.update({ where: { id: i.id }, data: { status: 'VERIFYING' } });
    reset();
    assert.equal((await runAutopilot(i.id, deps)).action, 'script');
  });

  test('half or more backed → no extra round', async () => {
    reset();
    const i = await item('VERIFYING');
    const report = await db.researchReport.create({ data: { contentItemId: i.id, status: 'AWAITING_REVIEW' } });
    await claim(report.id, 'Lions live in prides', 'VERIFIED');
    await claim(report.id, 'Lions sleep 20 hours', 'UNVERIFIED');
    assert.equal((await runAutopilot(i.id, deps)).action, 'script');
  });

  test('no backed fact after the deeper round → one fresh research round, never twice', async () => {
    reset();
    const i = await item('VERIFYING', { autoStage: DEEPER_RESEARCH });
    const report = await db.researchReport.create({ data: { contentItemId: i.id, status: 'AWAITING_REVIEW' } });
    await claim(report.id, 'Unbacked claim', 'UNVERIFIED');
    const r = await runAutopilot(i.id, deps);
    assert.equal(r.action, 'research');
    const fresh = await db.researchReport.findFirstOrThrow({ where: { contentItemId: i.id }, orderBy: { createdAt: 'desc' } });
    assert.notEqual(fresh.id, report.id, 'a new report: facts are found again');
    assert.deepEqual(started, [{ name: 'research', extra: { reportId: fresh.id } }]);
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: i.id } });
    assert.equal(after.autoStage, FRESH_RESEARCH);
    assert.equal(after.status, 'RESEARCHING');
    assert.equal((await db.researchReport.findUniqueOrThrow({ where: { id: report.id } })).status, 'AWAITING_REVIEW', 'the old report is untouched');
  });

  test('a factual idea with no backed fact stops after the fresh round and changes nothing', async () => {
    reset();
    const i = await item('VERIFYING', { autoStage: FRESH_RESEARCH });
    // The first round, clearly older (same-millisecond rows would make "latest" a coin toss).
    await db.researchReport.create({ data: { contentItemId: i.id, status: 'AWAITING_REVIEW', createdAt: new Date(Date.now() - 60_000) } });
    const report = await db.researchReport.create({ data: { contentItemId: i.id, status: 'AWAITING_REVIEW' } });
    const c = await claim(report.id, 'Unbacked claim', 'CONTRADICTED');
    await db.contentItem.update({ where: { id: i.id }, data: { autoStage: DEEPER_RESEARCH } }); // deeper round on the fresh report done too
    const r = await runAutopilot(i.id, deps);
    assert.equal(r.action, 'stopped');
    assert.match(r.action === 'stopped' ? r.reason : '', /None of the 1 facts/);
    assert.equal((await db.factClaim.findUniqueOrThrow({ where: { id: c.id } })).removed, false);
    assert.equal((await db.researchReport.findUniqueOrThrow({ where: { id: report.id } })).status, 'AWAITING_REVIEW');
    assert.equal(started.length, 0);
  });

  test('failed research stops with its reason', async () => {
    reset();
    const i = await item('VERIFYING');
    await db.researchReport.create({ data: { contentItemId: i.id, status: 'FAILED', error: 'search down' } });
    const r = await runAutopilot(i.id, deps);
    assert.match(r.action === 'stopped' ? r.reason : '', /search down/);
    assert.equal(retries.length, 0, 'not a passing failure: waits for the owner');
  });

  test('scripted → produce with the latest script version; in review → done', async () => {
    reset();
    const i = await item('SCRIPTED');
    const script = await db.script.create({ data: { contentItemId: i.id } });
    await db.scriptVersion.create({ data: { scriptId: script.id, version: 1, content: {} } });
    const v2 = await db.scriptVersion.create({ data: { scriptId: script.id, version: 2, content: {} } });
    assert.deepEqual(await runAutopilot(i.id, deps), { action: 'produce', id: v2.id });
    assert.deepEqual(started[0], { name: 'produce', extra: { scriptVersionId: v2.id } });
    assert.deepEqual(await runAutopilot(i.id, deps), { action: 'none' }, 'never renders twice');

    await db.contentItem.update({ where: { id: i.id }, data: { status: 'IN_REVIEW' } });
    assert.deepEqual(await runAutopilot(i.id, deps), { action: 'review' });
    assert.equal((await db.contentItem.findUniqueOrThrow({ where: { id: i.id } })).autoStage, 'review');
    assert.equal(started.length, 1);
  });

  test('research that failed for a passing reason is retried by itself: the retry starts a new run', async () => {
    reset();
    const i = await item('CLASSIFIED');
    await db.contentItem.update({ where: { id: i.id }, data: { autoStage: 'research' } });
    await db.researchReport.create({ data: { contentItemId: i.id, status: 'FAILED', error: 'Text AI request failed with status 503' } });
    const r = await runAutopilot(i.id, deps);
    assert.match(r.action === 'stopped' ? r.reason : '', /Research did not finish: .*status 503\. Auto mode tries again by itself in about 2 minutes/);
    assert.deepEqual(retries, [{ itemId: i.id, delayMs: 120_000 }]);
    assert.deepEqual(await runAutopilot(i.id, deps), { action: 'none' }, 'stopped until the retry comes');
    assert.equal((await runAutopilot(i.id, deps, { retry: true })).action, 'research');
    assert.equal((await db.contentItem.findUniqueOrThrow({ where: { id: i.id } })).autoError, null);
  });

  test('a scheduled retry never resumes a stop that needs the owner', async () => {
    reset();
    const i = await item('CLASSIFIED', { safetyChecked: false });
    assert.equal((await runAutopilot(i.id, deps)).action, 'stopped');
    assert.deepEqual(await runAutopilot(i.id, deps, { retry: true }), { action: 'none' });
    assert.equal(started.length, 0);
  });

  test('passing failures: 2, 10, 30 minutes, then it waits for the owner', async () => {
    reset();
    const i = await item('READY_FOR_SCRIPT');
    for (const want of [2, 10, 30]) {
      const r = await stopOrRetry(deps, i.id, userId, 'Writing the script', new Error('The model is overloaded'));
      assert.match(r.action === 'stopped' ? r.reason : '', new RegExp(`in about ${want} minutes`));
    }
    const last = await stopOrRetry(deps, i.id, userId, 'Writing the script', new Error('The model is overloaded'));
    assert.match(last.action === 'stopped' ? last.reason : '', /press “Continue automatically” to try again/);
    assert.deepEqual(
      retries.map((x) => x.delayMs / 60_000),
      [2, 10, 30],
    );
  });

  test('an idea that was never understood is classified again on resume', async () => {
    reset();
    const i = await item('DRAFT', { contentType: null });
    assert.equal((await runAutopilot(i.id, deps)).action, 'classify');
    assert.deepEqual(
      started.map((s) => s.name),
      ['classify'],
    );
  });

  test('after a failed render, resuming produces again unless a job is still running', async () => {
    reset();
    const i = await item('PRODUCING');
    const script = await db.script.create({ data: { contentItemId: i.id } });
    const v = await db.scriptVersion.create({ data: { scriptId: script.id, version: 1, content: {} } });
    const video = await db.video.create({ data: { scriptVersionId: v.id, outputSettings: {}, renderStatus: 'FAILED' } });
    const job = await db.generationJob.create({
      data: { ownerId: userId, type: 'RENDER', entityType: 'Video', entityId: video.id, correlationId: 'c', status: 'RUNNING' },
    });
    assert.deepEqual(await runAutopilot(i.id, deps), { action: 'waiting' });
    await db.generationJob.update({ where: { id: job.id }, data: { status: 'FAILED' } });
    assert.deepEqual(await runAutopilot(i.id, deps), { action: 'produce', id: v.id });
  });

  test('stopOrRetry records the reason on auto items only', async () => {
    reset();
    const auto = await item('READY_FOR_SCRIPT');
    const manual = await item('READY_FOR_SCRIPT', { mode: 'MANUAL' });
    for (const x of [auto, manual]) await stopOrRetry(deps, x.id, userId, 'Writing the script', new Error('invalid script format'));
    const a = await db.contentItem.findUniqueOrThrow({ where: { id: auto.id } });
    assert.equal(a.autoStage, 'stopped');
    assert.match(a.autoError ?? '', /Writing the script did not finish: invalid script format/);
    assert.equal((await db.contentItem.findUniqueOrThrow({ where: { id: manual.id } })).autoStage, null);
    assert.equal(retries.length, 0);
  });

  test('fact check off (the default): a factual idea goes straight to the script, no research', async () => {
    reset();
    const i = await item('CLASSIFIED', { factCheck: false });
    assert.deepEqual(await runAutopilot(i.id, deps), { action: 'script', id: i.id });
    assert.deepEqual(
      started.map((s) => s.name),
      ['script'],
    );
    assert.equal(await db.researchReport.count({ where: { contentItemId: i.id } }), 0);
  });

  test('fact check switched off during research: waits for the running round, then writes the script', async () => {
    reset();
    const i = await item('RESEARCHING', { factCheck: false });
    const report = await db.researchReport.create({ data: { contentItemId: i.id, status: 'RUNNING' } });
    const job = await db.generationJob.create({
      data: { ownerId: userId, type: 'RESEARCH', entityType: 'ResearchReport', entityId: report.id, correlationId: 'c', status: 'RUNNING' },
    });
    assert.deepEqual(await runAutopilot(i.id, deps), { action: 'waiting' });
    await db.generationJob.update({ where: { id: job.id }, data: { status: 'COMPLETED' } });
    assert.equal((await runAutopilot(i.id, deps)).action, 'script');
  });

  test('fact check off still needs the safety review', async () => {
    reset();
    const i = await item('CLASSIFIED', { factCheck: false, safetyChecked: false });
    assert.equal((await runAutopilot(i.id, deps)).action, 'stopped');
    assert.equal(started.length, 0);
  });
});
