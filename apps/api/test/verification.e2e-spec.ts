import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

const FREQ = 'Cats purr at frequencies between 25 and 150 hertz.';
const LARYNX = 'Purring is produced by the laryngeal muscles of the cat.';

describe('Verification and the generation gate (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;
  let itemId: string;
  let reportId: string;
  let ownerId: string;

  const post = (path: string, body: object = {}) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const patch = (path: string, body: object) =>
    agent.patch(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const get = (path: string) => agent.get(`/api/v1${path}`);
  const gate = async () =>
    (await get(`/content-items/${itemId}/verification-gate`).expect(200)).body;

  /** Research run completed by a stand-in worker, then a research snapshot frozen via the API. */
  async function completedResearch() {
    const { report } = (await post(`/content-items/${itemId}/research`).expect(202)).body;
    const base = {
      ownerId,
      reportId: report.id,
      retrievedAt: new Date(),
      query: 'q',
      provider: 'static',
      duplicates: [],
      status: 'OK' as const,
      httpStatus: 200,
    };
    await t.prisma.source.createMany({
      data: [
        {
          ...base,
          url: 'https://en.wikipedia.org/wiki/Purr',
          normalizedUrl: 'en.wikipedia.org/wiki/Purr',
          fingerprint: 'a'.repeat(64),
          site: 'wikipedia.org',
          excerpts: [`Domestic cats purr at frequencies between 25 and 150 hertz. ${LARYNX}`],
        },
        {
          ...base,
          url: 'https://www.si.edu/cats',
          normalizedUrl: 'si.edu/cats',
          fingerprint: 'b'.repeat(64),
          site: 'si.edu',
          excerpts: [FREQ],
        },
      ],
    });
    await t.prisma.researchReport.update({
      where: { id: report.id },
      data: { status: 'COMPLETED', completedAt: new Date() },
    });
    await t.prisma.generationJob.updateMany({
      where: { entityId: report.id },
      data: { status: 'SUCCEEDED' },
    });
    await post(`/research-reports/${report.id}/snapshots`).expect(201);
    return report.id as string;
  }

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDb(t.prisma);
    t.queue.jobs = [];
    t.queue.failing = false;
    ownerId = (await createUser(t.prisma, 'owner@example.com')).id;
    ({ agent, csrf } = await loginAgent(t.app, 'owner@example.com'));
    const projectId = (
      await post('/projects', { name: 'Cat Facts', category: 'ANIMALS_NATURE' }).expect(201)
    ).body.id;
    itemId = (
      await post(`/projects/${projectId}/content-items`, {
        title: 'Why cats purr',
        factCheck: true,
      }).expect(201)
    ).body.id;
    await t.prisma.contentItem.update({ where: { id: itemId }, data: { contentType: 'FACTUAL' } });
  });

  it('blocks factual content until research exists, then queues verification (202)', async () => {
    expect(await gate()).toMatchObject({
      allowed: false,
      path: 'FACTUAL',
      issues: [{ code: 'NO_RESEARCH' }],
    });
    reportId = await completedResearch();
    const res = await post(`/research-reports/${reportId}/verify`).expect(202);
    expect(t.queue.jobs.at(-1)).toMatchObject({
      queue: 'verification',
      name: 'verification.run',
      payload: {
        schemaVersion: 1,
        ownerId,
        entityId: reportId,
        generationJobId: res.body.job.id,
        data: { reportId, researchSnapshotId: res.body.researchSnapshotId },
      },
    });
    expect((await post(`/research-reports/${reportId}/verify`).expect(409)).body.code).toBe(
      'VERIFICATION_IN_PROGRESS',
    );
  });

  it('evaluates claims with evidence, finalises, and only opens the gate when all pass (AC-06.1/2)', async () => {
    reportId = await completedResearch();
    const ok = (await post(`/research-reports/${reportId}/claims`, { text: FREQ }).expect(201))
      .body;
    expect(ok).toMatchObject({ status: 'VERIFIED', origin: 'MANUAL', revision: 1 });
    expect(ok.evidence.length).toBe(2);
    expect(ok.evidence[0].source.url).toMatch(/^https:/);

    const bad = (
      await post(`/research-reports/${reportId}/claims`, {
        text: 'Cats can see in total darkness.',
      }).expect(201)
    ).body;
    expect(bad.status).toBe('UNVERIFIED');

    expect((await gate()).issues.map((i: { code: string }) => i.code)).toEqual([
      'NO_VERIFICATION',
      'CLAIM_NOT_VERIFIED',
    ]);

    const v1 = (await post(`/research-reports/${reportId}/finalize`).expect(201)).body;
    expect(v1).toMatchObject({ version: 1, passed: false });
    expect(await gate()).toMatchObject({ allowed: false });

    // An unverified claim can't be approved; it must be corrected, reworded or removed.
    const approve = await post(`/claims/${bad.id}/review`, {
      decision: 'APPROVE',
      rationale: 'I am sure this is right',
    });
    expect(approve.status).toBe(422);
    await post(`/claims/${bad.id}/review`, {
      decision: 'REMOVE',
      rationale: 'Not supported; the script will not say it',
    }).expect(200);
    expect((await gate()).issues[0].code).toBe('STALE_VERIFICATION');

    const v2 = (await post(`/research-reports/${reportId}/finalize`).expect(201)).body;
    expect(v2).toMatchObject({ version: 2, passed: true });
    const open = await gate();
    expect(open).toMatchObject({ allowed: true, verificationSnapshotId: v2.id, issues: [] });

    const frozen = (await get(`/verification-snapshots/${v1.id}`).expect(200)).body;
    expect(frozen.claims).toHaveLength(2); // v1 unchanged by later decisions
    expect(frozen.claims.find((c: { id: string }) => c.id === bad.id).removed).toBe(false);
  });

  it('re-verifies edited claims and makes earlier snapshots stale (P06-BE-07)', async () => {
    reportId = await completedResearch();
    const c = (await post(`/research-reports/${reportId}/claims`, { text: LARYNX }).expect(201))
      .body;
    await post(`/research-reports/${reportId}/finalize`).expect(201);
    expect((await gate()).allowed).toBe(true);

    // Whitespace/case-only edits keep the meaning and the verification.
    await patch(`/claims/${c.id}`, { text: `  ${LARYNX.toUpperCase()}` }).expect(200);
    expect((await gate()).allowed).toBe(true);

    const edited = (
      await patch(`/claims/${c.id}`, {
        text: 'Purring is not produced by the laryngeal muscles of the cat.',
      }).expect(200)
    ).body;
    expect(edited).toMatchObject({ status: 'CONTRADICTED', revision: 2 });
    expect((await gate()).issues[0].code).toBe('STALE_VERIFICATION');

    const history = (await get(`/claims/${c.id}/reviews`).expect(200)).body;
    expect(history[0]).toMatchObject({
      decision: 'EDITED',
      reviewerType: 'HUMAN',
      toStatus: 'CONTRADICTED',
    });
  });

  it('requires recorded human decisions for high-risk claims (P06-QA-04/05, AC-06.3)', async () => {
    reportId = await completedResearch();
    await t.prisma.researchReport.update({
      where: { id: reportId },
      data: { riskLevel: 'CRITICAL' },
    });
    const c = (await post(`/research-reports/${reportId}/claims`, { text: FREQ }).expect(201)).body;
    expect(c.status).toBe('NEEDS_HUMAN_REVIEW');
    await post(`/research-reports/${reportId}/finalize`).expect(201);
    expect((await gate()).issues.map((i: { code: string }) => i.code)).toContain(
      'CLAIM_NEEDS_REVIEW',
    );

    const short = await post(`/claims/${c.id}/review`, { decision: 'APPROVE', rationale: 'ok' });
    expect(short.status).toBe(400);
    const approved = (
      await post(`/claims/${c.id}/review`, {
        decision: 'APPROVE',
        rationale: 'Two independent sources agree on the range',
      }).expect(200)
    ).body;
    expect(approved).toMatchObject({
      status: 'VERIFIED',
      autoStatus: 'NEEDS_HUMAN_REVIEW',
      humanDecided: true,
    });

    const [latest] = (await get(`/claims/${c.id}/reviews`).expect(200)).body;
    expect(latest).toMatchObject({
      reviewerType: 'HUMAN',
      reviewerId: ownerId,
      decision: 'APPROVE',
      fromStatus: 'NEEDS_HUMAN_REVIEW',
      toStatus: 'VERIFIED',
      policyVersion: expect.stringMatching(/^verification-/) as unknown,
    });
    expect(latest.sourceIds).toHaveLength(2);
    await post(`/research-reports/${reportId}/finalize`).expect(201);
    expect((await gate()).allowed).toBe(true);
  });

  it('cannot be bypassed by sending status or unknown decisions (P06-QA-01, AC-06.5)', async () => {
    reportId = await completedResearch();
    const c = (
      await post(`/research-reports/${reportId}/claims`, {
        text: 'Cats can see in total darkness.',
      }).expect(201)
    ).body;
    await patch(`/claims/${c.id}`, { status: 'VERIFIED' }).expect(400);
    await post(`/research-reports/${reportId}/claims`, {
      text: 'Cats glow in the dark.',
      status: 'VERIFIED',
    }).expect(400);
    await post(`/claims/${c.id}/review`, {
      decision: 'VERIFY',
      rationale: 'trust me please',
    }).expect(400);
    // Factual content can't relabel a claim as creative to skip sourcing.
    expect((await patch(`/claims/${c.id}`, { type: 'CREATIVE' }).expect(422)).body.code).toBe(
      'CREATIVE_NOT_ALLOWED',
    );
    await post(`/research-reports/${reportId}/finalize`).expect(201);
    expect((await gate()).allowed).toBe(false);
  });

  it('verifies only the factual part of mixed content and skips sourcing for fiction (P06-QA-02/03)', async () => {
    reportId = await completedResearch();
    await t.prisma.contentItem.update({ where: { id: itemId }, data: { contentType: 'MIXED' } });
    const story = (
      await post(`/research-reports/${reportId}/claims`, {
        text: 'Mittens the cat sang a purring lullaby.',
        type: 'CREATIVE',
      }).expect(201)
    ).body;
    expect(story.status).toBe('NOT_APPLICABLE');
    await post(`/research-reports/${reportId}/finalize`).expect(201);
    expect((await gate()).issues.map((i: { code: string }) => i.code)).toEqual(['NO_CLAIMS']);
    await post(`/research-reports/${reportId}/claims`, { text: FREQ }).expect(201);
    await post(`/research-reports/${reportId}/finalize`).expect(201);
    expect((await gate()).allowed).toBe(true);

    await t.prisma.contentItem.update({
      where: { id: itemId },
      data: { contentType: 'FICTIONAL' },
    });
    expect(await gate()).toMatchObject({ allowed: true, path: 'FICTIONAL' });
  });

  it("hides another owner's claims, reports and gate (404)", async () => {
    reportId = await completedResearch();
    const c = (await post(`/research-reports/${reportId}/claims`, { text: FREQ }).expect(201)).body;
    const snap = (await post(`/research-reports/${reportId}/finalize`).expect(201)).body;
    await createUser(t.prisma, 'other@example.com');
    const o = await loginAgent(t.app, 'other@example.com');
    const oget = (p: string) => o.agent.get(`/api/v1${p}`);
    const opost = (p: string, b: object = {}) =>
      o.agent.post(`/api/v1${p}`).set('x-csrf-token', o.csrf).send(b);
    await oget(`/research-reports/${reportId}/claims`).expect(404);
    await oget(`/claims/${c.id}/reviews`).expect(404);
    await oget(`/verification-snapshots/${snap.id}`).expect(404);
    await oget(`/content-items/${itemId}/verification-gate`).expect(404);
    await opost(`/claims/${c.id}/review`, {
      decision: 'REJECT',
      rationale: 'not mine to judge',
    }).expect(404);
    await opost(`/research-reports/${reportId}/finalize`).expect(404);
    await opost(`/research-reports/${reportId}/verify`).expect(404);
  });
});
