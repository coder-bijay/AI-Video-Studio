import { createHash } from 'node:crypto';
import { EMPTY_SCRIPT_BRIEF, heuristicScript, type ScriptContent } from '@uvs/ai-core';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

const FACT = 'Cats purr at frequencies between 25 and 150 hertz.';

describe('Script Studio (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;
  let itemId: string;
  let ownerId: string;

  const post = (path: string, body: object = {}) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const patch = (path: string, body: object) =>
    agent.patch(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const get = (path: string) => agent.get(`/api/v1${path}`);

  /** Research + one verified claim + finalised verification, through the real API. */
  async function verified() {
    const { report } = (await post(`/content-items/${itemId}/research`).expect(202)).body;
    await t.prisma.source.create({
      data: {
        ownerId,
        reportId: report.id,
        url: 'https://www.si.edu/cats',
        normalizedUrl: 'si.edu/cats',
        fingerprint: 'b'.repeat(64),
        site: 'si.edu',
        retrievedAt: new Date(),
        status: 'OK',
        excerpts: [FACT],
        query: 'q',
        provider: 'static',
        duplicates: [],
      },
    });
    await t.prisma.researchReport.update({
      where: { id: report.id },
      data: { status: 'COMPLETED' },
    });
    await t.prisma.generationJob.updateMany({
      where: { entityId: report.id },
      data: { status: 'SUCCEEDED' },
    });
    await post(`/research-reports/${report.id}/snapshots`).expect(201);
    const claim = (await post(`/research-reports/${report.id}/claims`, { text: FACT }).expect(201))
      .body;
    expect(claim.status).toBe('VERIFIED');
    const snap = (await post(`/research-reports/${report.id}/finalize`).expect(201)).body;
    return {
      reportId: report.id as string,
      claimId: claim.id as string,
      snapId: snap.id as string,
    };
  }

  /** Stand-in for the content worker: store version 1 the way the worker does. */
  async function storedVersion(claimId: string, snapId: string) {
    const content = heuristicScript({
      language: 'en',
      mode: 'IDEA',
      brief: EMPTY_SCRIPT_BRIEF,
      assets: [],
      item: {
        title: 'Why cats purr',
        topic: 'purring',
        prompt: '',
        contentType: 'FACTUAL',
        category: 'ANIMALS_NATURE',
        riskLevel: 'LOW',
      },
      rules: {
        safety: {},
        style: { tone: '', readingLevel: '', callToAction: '' },
        disclosure: { aiGeneratedLabel: true },
      },
      defaults: { channelName: 'Cat Facts', durationSec: 40, visualStyle: 'watercolor', tone: '' },
      audience: null,
      template: { customInstructions: '' },
      claims: [{ id: claimId, text: FACT, type: 'FACTUAL' }],
      instructions: '',
      references: {
        contextSnapshotId: null,
        researchSnapshotId: null,
        verificationSnapshotId: snapId,
      },
    });
    const ctx = await t.prisma.contextSnapshot.findFirstOrThrow({
      where: { ownerId },
      orderBy: { createdAt: 'desc' },
    });
    const script = await t.prisma.script.create({
      data: { ownerId, contentItemId: itemId, language: 'en', latestVersion: 1 },
    });
    const v = await t.prisma.scriptVersion.create({
      data: {
        ownerId,
        scriptId: script.id,
        version: 1,
        language: 'en',
        origin: 'GENERATED',
        content: content,
        contentHash: createHash('sha256').update(JSON.stringify(content)).digest('hex'),
        contextSnapshotId: ctx.id,
        verificationSnapshotId: snapId,
        claimIds: [claimId],
        durationSec: 40,
        notes: [],
      },
    });
    return { content, versionId: v.id, scriptId: script.id };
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
      await post('/projects', {
        name: 'Cat Facts',
        category: 'ANIMALS_NATURE',
        languages: ['en', 'ne'],
      }).expect(201)
    ).body.id;
    itemId = (
      await post(`/projects/${projectId}/content-items`, {
        title: 'Why cats purr',
        factCheck: true,
      }).expect(201)
    ).body.id;
    await t.prisma.contentItem.update({ where: { id: itemId }, data: { contentType: 'FACTUAL' } });
  });

  it('blocks factual script generation at the API until verification passes (AC-07.1, P06-QA-01)', async () => {
    const res = await post(`/content-items/${itemId}/scripts/generate`).expect(422);
    expect(res.body.code).toBe('VERIFICATION_GATE_BLOCKED');
    expect(res.body.details.issues[0].code).toBe('NO_RESEARCH');
    expect(t.queue.jobs).toHaveLength(0);
  });

  it('queues generation with frozen references once verified, then closes again when stale', async () => {
    const v = await verified();
    const res = await post(`/content-items/${itemId}/scripts/generate`, {
      languages: ['en', 'ne'],
    }).expect(202);
    expect(res.body).toMatchObject({ languages: ['en', 'ne'], path: 'FACTUAL' });
    expect(t.queue.jobs.at(-1)).toMatchObject({
      queue: 'content',
      name: 'content.script',
      payload: {
        schemaVersion: 1,
        entityId: itemId,
        data: { contentItemId: itemId, languages: ['en', 'ne'], verificationSnapshotId: v.snapId },
      },
    });
    expect(
      (t.queue.jobs.at(-1)?.payload as { data: { contextSnapshotId: string } }).data
        .contextSnapshotId,
    ).toBeTruthy();
    expect((await post(`/content-items/${itemId}/scripts/generate`).expect(409)).body.code).toBe(
      'SCRIPT_IN_PROGRESS',
    );

    await t.prisma.generationJob.updateMany({
      where: { entityId: itemId },
      data: { status: 'SUCCEEDED' },
    });
    await post(`/claims/${v.claimId}/review`, {
      decision: 'REMOVE',
      rationale: 'Dropping this from the video',
    }).expect(200);
    const stale = await post(`/content-items/${itemId}/scripts/generate`).expect(422);
    expect(stale.body.details.issues.map((i: { code: string }) => i.code)).toContain(
      'STALE_VERIFICATION',
    );
  });

  it("writes in the item's first enabled language by default", async () => {
    await verified();
    await t.prisma.contentItem.update({ where: { id: itemId }, data: { languages: ['ne', 'en'] } });
    const res = await post(`/content-items/${itemId}/scripts/generate`).expect(202);
    expect(res.body.languages).toEqual(['ne']);
    await t.prisma.generationJob.updateMany({ data: { status: 'SUCCEEDED' } });
    // A language the project no longer enables falls back to the project's default.
    await t.prisma.project.updateMany({ data: { languages: ['en'] } });
    expect(
      (await post(`/content-items/${itemId}/scripts/generate`).expect(202)).body.languages,
    ).toEqual(['en']);
  });

  it('only allows enabled languages', async () => {
    await verified();
    await t.prisma.project.updateMany({ data: { languages: ['en'] } });
    expect(
      (await post(`/content-items/${itemId}/scripts/generate`, { languages: ['ne'] }).expect(422))
        .body.code,
    ).toBe('LANGUAGE_NOT_ENABLED');
  });

  it('stores edits as new versions and re-checks traceability (P07-QA-01/03, AC-07.3)', async () => {
    const v = await verified();
    const { content, versionId, scriptId } = await storedVersion(v.claimId, v.snapId);
    const factualIdx = content.scenes.findIndex((s) => s.factual);
    const edit = (change: (c: ScriptContent) => void) => {
      const c = structuredClone(content);
      change(c);
      return patch(`/script-versions/${versionId}`, { content: c });
    };

    const faithful = (
      await edit((c) => {
        c.scenes[factualIdx]!.narration = 'Cats purr at between 25 and 150 hertz frequencies.';
        c.hook = 'Why do cats purr?';
      }).expect(201)
    ).body;
    expect(faithful).toMatchObject({
      version: 2,
      origin: 'EDITED',
      parentVersionId: versionId,
      traceable: true,
    });
    expect(faithful.claimIds).toEqual([v.claimId]);

    const drift = (
      await edit((c) => {
        c.scenes[factualIdx]!.narration = 'Dogs bark at 500 hertz when they are happy.';
      }).expect(201)
    ).body;
    expect(drift).toMatchObject({ version: 3, traceable: false, needsReview: true });
    expect(drift.issues.map((i: { code: string }) => i.code)).toEqual(
      expect.arrayContaining(['NARRATION_DRIFT', 'UNSUPPORTED_NUMBER']),
    );

    const unlinked = (
      await edit((c) => {
        c.scenes[factualIdx]!.claimIds = [];
      }).expect(201)
    ).body;
    expect(unlinked.issues[0].code).toBe('FACTUAL_WITHOUT_CLAIM');

    // The original is untouched and all versions are listed.
    const original = (await get(`/script-versions/${versionId}`).expect(200)).body;
    expect(original.content).toEqual(content);
    expect(
      (await get(`/scripts/${scriptId}/versions`).expect(200)).body.map(
        (x: { version: number }) => x.version,
      ),
    ).toEqual([4, 3, 2, 1]);
    const list = (await get(`/content-items/${itemId}/scripts`).expect(200)).body;
    expect(list.scripts[0]).toMatchObject({ language: 'en', latestVersion: 4 });

    await patch(`/script-versions/${versionId}`, { content }).expect(409);
    const invalid = await patch(`/script-versions/${versionId}`, {
      content: { ...content, scenes: [] },
    }).expect(422);
    expect(invalid.body.code).toBe('INVALID_SCRIPT');
  });

  it('flags banned phrases from the rules on edit', async () => {
    const v = await verified();
    await t.prisma.contextSnapshot.updateMany({
      data: {
        context: {
          rules: {
            safety: {
              ageAppropriate: true,
              maxViolence: 'none',
              disallowedTopics: ['gambling'],
              requireOriginality: true,
              requireRightsCheck: true,
            },
            verification: {
              requireForFactual: true,
              minSourcesPerClaim: 1,
              minIndependentSourcesHighRisk: 2,
              maxSourceAgeDays: null,
              humanReviewRiskLevels: ['CRITICAL'],
            },
            disclosure: { aiGeneratedLabel: true },
            style: {
              tone: '',
              readingLevel: '',
              callToAction: '',
              bannedPhrases: [],
              customInstructions: '',
            },
          },
        },
      },
    });
    const { content, versionId } = await storedVersion(v.claimId, v.snapId);
    const c = structuredClone(content);
    c.cta = 'Try gambling on cat races!';
    const res = (await patch(`/script-versions/${versionId}`, { content: c }).expect(201)).body;
    expect(res).toMatchObject({ traceable: false });
    expect(res.issues[0].code).toBe('DISALLOWED_TOPIC');
  });

  it('flags text copied from a source on edit, but allows the cited claim wording (originality)', async () => {
    const v = await verified();
    const passage =
      'Domestic cats often purr while they rest in a warm sunny spot, and many owners say the gentle sound helps them relax after a long and tiring day at work in the busy city centre.';
    await t.prisma.source.create({
      data: {
        ownerId,
        reportId: v.reportId,
        url: 'https://example.org/cat-life',
        normalizedUrl: 'example.org/cat-life',
        fingerprint: 'c'.repeat(64),
        site: 'example.org',
        title: 'Cat life',
        retrievedAt: new Date(),
        status: 'OK',
        excerpts: [passage],
        query: 'q',
        provider: 'static',
        duplicates: [],
      },
    });
    const { content, versionId } = await storedVersion(v.claimId, v.snapId);
    const factualIdx = content.scenes.findIndex((s) => s.factual);
    const otherIdx = content.scenes.findIndex((s) => !s.factual);
    const c = structuredClone(content);
    c.scenes[factualIdx]!.narration = FACT; // The verified claim's own wording is fine.
    c.scenes[otherIdx]!.narration = passage;
    const res = (await patch(`/script-versions/${versionId}`, { content: c }).expect(201)).body;
    expect(res.traceable).toBe(false);
    const copied = res.issues.filter((i: { code: string }) => i.code === 'COPIED_TEXT');
    expect(copied).toEqual([
      expect.objectContaining({ severity: 'error', scene: otherIdx, reference: 'Cat life' }),
    ]);
  });

  it('still flags copied source text when fact-checking is off (originality uses the research)', async () => {
    const v = await verified();
    const passage =
      'Domestic cats often purr while they rest in a warm sunny spot, and many owners say the gentle sound helps them relax after a long and tiring day at work in the busy city centre.';
    await t.prisma.source.create({
      data: {
        ownerId,
        reportId: v.reportId,
        url: 'https://example.org/cat-life',
        normalizedUrl: 'example.org/cat-life',
        fingerprint: 'd'.repeat(64),
        site: 'example.org',
        title: 'Cat life',
        retrievedAt: new Date(),
        status: 'OK',
        excerpts: [passage],
        query: 'q',
        provider: 'static',
        duplicates: [],
      },
    });
    const { content, versionId } = await storedVersion(v.claimId, v.snapId);
    // Written with fact-checking off: no verification snapshot on the version.
    await t.prisma.scriptVersion.update({
      where: { id: versionId },
      data: { verificationSnapshotId: null, claimIds: [], context: { factCheck: false } },
    });
    const c = structuredClone(content);
    const idx = c.scenes.findIndex((s) => s.kind === 'INTRO');
    c.scenes[idx]!.narration = passage;
    const res = (await patch(`/script-versions/${versionId}`, { content: c }).expect(201)).body;
    const copied = res.issues.filter((i: { code: string }) => i.code === 'COPIED_TEXT');
    expect(copied).toEqual([
      expect.objectContaining({ severity: 'error', scene: idx, reference: 'Cat life' }),
    ]);
    expect(res.traceable).toBe(false);
  });

  it('lets fiction through without research (AC-06.4)', async () => {
    await t.prisma.contentItem.update({
      where: { id: itemId },
      data: { contentType: 'FICTIONAL' },
    });
    const res = await post(`/content-items/${itemId}/scripts/generate`).expect(202);
    expect(res.body.path).toBe('FICTIONAL');
    expect(t.queue.jobs.at(-1)).toMatchObject({
      payload: { data: { verificationSnapshotId: null, languages: ['en'] } },
    });
  });

  it('starts one script when Generate is pressed twice at once (QA audit)', async () => {
    await t.prisma.contentItem.update({
      where: { id: itemId },
      data: { contentType: 'FICTIONAL' },
    });
    const results = await Promise.all([
      post(`/content-items/${itemId}/scripts/generate`),
      post(`/content-items/${itemId}/scripts/generate`),
      post(`/content-items/${itemId}/scripts/generate`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([202, 409, 409]);
    expect(
      await t.prisma.generationJob.count({ where: { entityId: itemId, type: 'content.script' } }),
    ).toBe(1);
    expect(t.queue.jobs.filter((j) => j.name === 'content.script')).toHaveLength(1);
  });

  it('writes the script without research when fact checking is off, and the gate returns when it is on', async () => {
    const projectId = (await get(`/content-items/${itemId}`).expect(200)).body.projectId as string;
    const created = (
      await post(`/projects/${projectId}/content-items`, { title: 'Why dogs wag' }).expect(201)
    ).body;
    expect(created.factCheck).toBe(false); // off by default
    await t.prisma.contentItem.update({
      where: { id: created.id },
      data: { contentType: 'FACTUAL' },
    });
    const gate = (await get(`/content-items/${created.id}/verification-gate`).expect(200)).body;
    expect(gate).toMatchObject({ allowed: true, path: 'UNCHECKED', issues: [] });
    const res = await post(`/content-items/${created.id}/scripts/generate`).expect(202);
    expect(res.body.path).toBe('UNCHECKED');
    expect(t.queue.jobs.at(-1)).toMatchObject({
      payload: { data: { contentItemId: created.id, verificationSnapshotId: null } },
    });
    await t.prisma.generationJob.updateMany({ data: { status: 'SUCCEEDED' } });

    // Switched on: the strict gate applies again, unchanged.
    await agent
      .patch(`/api/v1/content-items/${created.id}`)
      .set('x-csrf-token', csrf)
      .send({ factCheck: true })
      .expect(200);
    const blocked = await post(`/content-items/${created.id}/scripts/generate`).expect(422);
    expect(blocked.body.code).toBe('VERIFICATION_GATE_BLOCKED');
  });

  it("hides another owner's scripts (404)", async () => {
    const v = await verified();
    const { versionId, scriptId, content } = await storedVersion(v.claimId, v.snapId);
    await createUser(t.prisma, 'other@example.com');
    const o = await loginAgent(t.app, 'other@example.com');
    await o.agent.get(`/api/v1/script-versions/${versionId}`).expect(404);
    await o.agent.get(`/api/v1/scripts/${scriptId}/versions`).expect(404);
    await o.agent.get(`/api/v1/content-items/${itemId}/scripts`).expect(404);
    await o.agent
      .patch(`/api/v1/script-versions/${versionId}`)
      .set('x-csrf-token', o.csrf)
      .send({ content })
      .expect(404);
    await o.agent
      .post(`/api/v1/content-items/${itemId}/scripts/generate`)
      .set('x-csrf-token', o.csrf)
      .send({})
      .expect(404);
  });
});
