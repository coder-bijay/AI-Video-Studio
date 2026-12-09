/**
 * Phase 14 — account deletion against a real Postgres: proves the User cascade reaches
 * every owned table and that Source rows (not linked to User) are removed explicitly.
 * Runs only when TEST_DATABASE_URL is set (see docs/runbooks.md → "Integration tests").
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@avs/database';
import { prismaAccountDeletionStore, runAccountDeletion } from './account-deletion';

const url = process.env.TEST_DATABASE_URL;
const email = (tag: string) => `${tag}-${randomBytes(6).toString('hex')}@example.test`;

describe('account deletion on Postgres', { skip: url ? false : 'TEST_DATABASE_URL not set' }, () => {
  let db: PrismaClient;
  before(() => {
    db = new PrismaClient({ datasourceUrl: url });
  });
  after(async () => {
    await db?.$disconnect();
  });

  async function seedAccount(requested: boolean) {
    const user = await db.user.create({ data: { email: email('del'), passwordHash: 'x', deletionRequestedAt: requested ? new Date() : null } });
    const project = await db.project.create({ data: { ownerId: user.id, name: 'P' } });
    await db.contentItem.create({ data: { projectId: project.id, prompt: 'Why do cats purr?' } });
    await db.asset.create({
      data: {
        ownerId: user.id,
        projectId: project.id,
        type: 'IMAGE',
        storageKey: `${user.id}/${project.id}/${randomBytes(4).toString('hex')}.png`,
        mimeType: 'image/png',
        size: 1,
        checksum: '',
      },
    });
    await db.source.create({ data: { ownerId: user.id, url: 'https://example.org/a', title: 'A', fingerprint: randomBytes(8).toString('hex') } });
    await db.usageEvent.create({ data: { ownerId: user.id, provider: 'openai', operation: 'chat' } });
    await db.session.create({
      data: { userId: user.id, tokenHash: 'h', expiresAt: new Date(Date.now() + 1e6), absoluteExpiresAt: new Date(Date.now() + 1e7) },
    });
    return user.id;
  }

  async function remaining(userId: string) {
    const [users, projects, assets, sources, usage, sessions] = await Promise.all([
      db.user.count({ where: { id: userId } }),
      db.project.count({ where: { ownerId: userId } }),
      db.asset.count({ where: { ownerId: userId } }),
      db.source.count({ where: { ownerId: userId } }),
      db.usageEvent.count({ where: { ownerId: userId } }),
      db.session.count({ where: { userId } }),
    ]);
    return { users, projects, assets, sources, usage, sessions };
  }

  test('erases every row the account owns; a bystander account is untouched', async () => {
    const victim = await seedAccount(true);
    const bystander = await seedAccount(false);
    const swept: string[] = [];
    const r = await runAccountDeletion(victim, { store: prismaAccountDeletionStore(db), deleteOwnerObjects: async (id) => (swept.push(id), 1) });
    assert.deepEqual(r, { status: 'deleted', objects: 2, sources: 1 });
    assert.deepEqual(swept, [victim, victim]);
    assert.deepEqual(await remaining(victim), { users: 0, projects: 0, assets: 0, sources: 0, usage: 0, sessions: 0 });
    assert.deepEqual(await remaining(bystander), { users: 1, projects: 1, assets: 1, sources: 1, usage: 1, sessions: 1 });

    // The bystander never asked: a job naming them does nothing.
    assert.deepEqual(await runAccountDeletion(bystander, { store: prismaAccountDeletionStore(db), deleteOwnerObjects: async () => assert.fail() }), {
      status: 'not-requested',
    });
    await db.source.deleteMany({ where: { ownerId: bystander } });
    await db.user.delete({ where: { id: bystander } });
  });

  test('erases an account that approved, reviewed and published a video', async () => {
    // The full flow leaves rows that point back at the user directly (Approval.reviewerId,
    // VerificationReview.reviewerId) or through a social account (PublishJob.socialAccountId).
    const user = await db.user.create({ data: { email: email('pub'), passwordHash: 'x', deletionRequestedAt: new Date() } });
    const project = await db.project.create({ data: { ownerId: user.id, name: 'P' } });
    const item = await db.contentItem.create({ data: { projectId: project.id, prompt: 'Why do cats purr?' } });
    const report = await db.researchReport.create({ data: { contentItemId: item.id, status: 'FINALIZED' } });
    const claim = await db.factClaim.create({ data: { reportId: report.id, text: 'Cats purr', normalizedText: 'cats purr', status: 'VERIFIED' } });
    await db.verificationReview.create({
      data: {
        claimId: claim.id,
        reviewerType: 'HUMAN',
        reviewerId: user.id,
        decision: 'APPROVE',
        resultingStatus: 'VERIFIED',
        rationale: 'checked',
        policyVersion: 'v1',
      },
    });
    const script = await db.script.create({ data: { contentItemId: item.id } });
    const version = await db.scriptVersion.create({ data: { scriptId: script.id, version: 1, content: {}, researchReportId: report.id } });
    const video = await db.video.create({ data: { scriptVersionId: version.id, renderStatus: 'READY', outputSettings: {}, checksum: 'c' } });
    await db.approval.create({ data: { videoId: video.id, revision: 1, checksum: 'c', decision: 'APPROVED', reviewerId: user.id } });
    const account = await db.socialAccount.create({
      data: { ownerId: user.id, platform: 'YOUTUBE', remoteAccountId: randomBytes(6).toString('hex'), displayName: 'Ch', accessTokenEnc: 'enc' },
    });
    const job = await db.publishJob.create({
      data: {
        videoId: video.id,
        revision: 1,
        platform: 'YOUTUBE',
        socialAccountId: account.id,
        idempotencyKey: randomBytes(8).toString('hex'),
        title: 't',
        description: 'd',
        status: 'PUBLISHED',
      },
    });
    await db.publishLog.create({ data: { publishJobId: job.id, event: 'published' } });

    const r = await runAccountDeletion(user.id, { store: prismaAccountDeletionStore(db), deleteOwnerObjects: async () => 0 });
    assert.deepEqual(r, { status: 'deleted', objects: 0, sources: 0 });
    const left = await Promise.all([
      db.user.count({ where: { id: user.id } }),
      db.video.count({ where: { id: video.id } }),
      db.approval.count({ where: { reviewerId: user.id } }),
      db.verificationReview.count({ where: { claimId: claim.id } }),
      db.socialAccount.count({ where: { id: account.id } }),
      db.publishJob.count({ where: { id: job.id } }),
      db.publishLog.count({ where: { publishJobId: job.id } }),
    ]);
    assert.deepEqual(left, [0, 0, 0, 0, 0, 0, 0]);
  });
});
