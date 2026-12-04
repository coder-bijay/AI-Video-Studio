/**
 * Phase 5 — research report lifecycle against a real Postgres.
 * Runs only when TEST_DATABASE_URL is set (see docs/runbooks.md → "Integration tests").
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { PrismaClient } from '@avs/database';
import { prismaResearchReportStore, trackResearch } from './research-status';

const url = process.env.TEST_DATABASE_URL;

describe('research report status on Postgres', { skip: url ? false : 'TEST_DATABASE_URL not set' }, () => {
  let db: PrismaClient;
  let userId = '';
  before(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    userId = (await db.user.create({ data: { email: `research-${randomBytes(6).toString('hex')}@example.test`, passwordHash: 'x' } })).id;
  });
  after(async () => {
    if (userId) await db.user.delete({ where: { id: userId } });
    await db?.$disconnect();
  });

  async function seed(itemStatus: 'RESEARCHING' | 'VERIFYING' = 'RESEARCHING') {
    const project = await db.project.create({ data: { ownerId: userId, name: 'P' } });
    const item = await db.contentItem.create({ data: { projectId: project.id, prompt: 'How do volcanoes erupt?', status: itemStatus } });
    const report = await db.researchReport.create({ data: { contentItemId: item.id, status: 'PENDING' } });
    return { item, report };
  }

  test('a failed attempt ends FAILED with its reason and the item can be researched again', async () => {
    const { item, report } = await seed();
    const store = prismaResearchReportStore(db);
    await assert.rejects(
      trackResearch(store, report.id, async () => {
        assert.equal((await db.researchReport.findUniqueOrThrow({ where: { id: report.id } })).status, 'RUNNING');
        throw new Error('search down');
      }),
    );
    const r = await db.researchReport.findUniqueOrThrow({ where: { id: report.id } });
    assert.equal(r.status, 'FAILED');
    assert.equal(r.error, 'search down');
    assert.equal((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status, 'CLASSIFIED');

    await trackResearch(store, report.id, async () => {
      await db.researchReport.update({ where: { id: report.id }, data: { status: 'AWAITING_REVIEW' } });
    });
    const again = await db.researchReport.findUniqueOrThrow({ where: { id: report.id } });
    assert.equal(again.status, 'AWAITING_REVIEW');
    assert.equal(again.error, null);
  });

  test('markFailed never downgrades a report that already moved on, nor an item past research', async () => {
    const { item, report } = await seed('VERIFYING');
    await db.researchReport.update({ where: { id: report.id }, data: { status: 'AWAITING_REVIEW' } });
    await prismaResearchReportStore(db).markFailed(report.id, 'late failure');
    assert.equal((await db.researchReport.findUniqueOrThrow({ where: { id: report.id } })).status, 'AWAITING_REVIEW');
    assert.equal((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status, 'VERIFYING');
  });
});
