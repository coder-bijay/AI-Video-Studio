/**
 * Auto mode's banner data against a real Postgres: the step running now (its own, its research and
 * fact checks, its renders) and how long nothing changed. Runs only when TEST_DATABASE_URL is set.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@avs/database';
import { autoActivity } from './auto-activity';

const url = process.env.TEST_DATABASE_URL;

describe('auto mode activity on Postgres', { skip: url ? false : 'TEST_DATABASE_URL not set' }, () => {
  let db: PrismaClient;
  let userId = '';

  before(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    userId = (await db.user.create({ data: { email: `act-${randomBytes(6).toString('hex')}@example.test`, passwordHash: 'x' } })).id;
  });
  after(async () => {
    if (userId) await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  });

  test('reports the fact check running on the idea’s report, ignoring auto mode’s own bookkeeping and other ideas', async () => {
    const project = await db.project.create({ data: { ownerId: userId, name: `P-${randomBytes(3).toString('hex')}` } });
    const item = await db.contentItem.create({ data: { projectId: project.id, prompt: 'KTM', status: 'VERIFYING', mode: 'AUTO' } });
    const other = await db.contentItem.create({ data: { projectId: project.id, prompt: 'Other', status: 'VERIFYING', mode: 'AUTO' } });
    const report = await db.researchReport.create({ data: { contentItemId: item.id, status: 'AWAITING_REVIEW' } });
    const job = (type: 'VERIFY' | 'AUTOPILOT' | 'SCRIPT', entityType: string, entityId: string, status: 'QUEUED' | 'RUNNING' | 'COMPLETED') =>
      db.generationJob.create({
        data: { ownerId: userId, type, entityType, entityId, correlationId: 'c', status, progress: 40, message: 'Verifying claim 12 of 30' },
      });

    await job('SCRIPT', 'ContentItem', other.id, 'RUNNING');
    assert.equal((await autoActivity(db, item)).job, null, 'another idea’s step is not this one’s');

    const verify = await job('VERIFY', 'ResearchReport', report.id, 'RUNNING');
    await job('AUTOPILOT', 'ContentItem', item.id, 'RUNNING');
    const at = new Date(verify.updatedAt.getTime() + 90_000);
    const a = await autoActivity(db, item, at);
    assert.deepEqual(a.job, { type: 'VERIFY', status: 'RUNNING', progress: 40, message: 'Verifying claim 12 of 30', sinceSec: 90 });
    assert.ok(a.idleSec <= 90);

    await db.generationJob.updateMany({ where: { ownerId: userId }, data: { status: 'COMPLETED' } });
    const later = new Date(Date.now() + 5 * 60_000);
    const idle = await autoActivity(db, item, later);
    assert.equal(idle.job, null);
    assert.ok(idle.idleSec >= 299 && idle.idleSec <= 301, `idle about 5 minutes, got ${idle.idleSec}`);
  });
});
