import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

describe('Research and sources (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;
  let projectId: string;
  let itemId: string;
  let ownerId: string;

  const post = (path: string, body: object = {}) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const get = (path: string) => agent.get(`/api/v1${path}`);

  /** Stand-in for the content worker: store two sources (one failed) and complete the report. */
  async function workerCompletes(reportId: string) {
    const r = await t.prisma.researchReport.findUniqueOrThrow({ where: { id: reportId } });
    const base = {
      ownerId: r.ownerId,
      reportId,
      retrievedAt: new Date('2026-12-01T00:00:00Z'),
      query: 'cats purr',
      provider: 'static',
      duplicates: [],
    };
    await t.prisma.source.createMany({
      data: [
        {
          ...base,
          url: 'https://en.wikipedia.org/wiki/Purr',
          normalizedUrl: 'en.wikipedia.org/wiki/Purr',
          fingerprint: 'a'.repeat(64),
          site: 'wikipedia.org',
          title: 'Purr',
          publisher: 'Wikipedia',
          publishedAt: new Date('2025-01-01'),
          contentHash: 'c'.repeat(64),
          httpStatus: 200,
          status: 'OK',
          excerpts: ['Cats purr at 25 to 150 hertz.'],
          preferred: true,
        },
        {
          ...base,
          url: 'https://www.si.edu/cats',
          normalizedUrl: 'si.edu/cats',
          fingerprint: 'b'.repeat(64),
          site: 'si.edu',
          title: 'Cats',
          contentHash: 'd'.repeat(64),
          httpStatus: 200,
          status: 'OK',
          excerpts: ['Domestic cats purr when content.'],
        },
        {
          ...base,
          url: 'https://gone.example.org/x',
          normalizedUrl: 'gone.example.org/x',
          fingerprint: 'e'.repeat(64),
          site: 'example.org',
          httpStatus: 404,
          status: 'INACCESSIBLE',
          statusReason: 'HTTP 404',
          excerpts: [],
        },
      ],
    });
    await t.prisma.researchReport.update({
      where: { id: reportId },
      data: { status: 'COMPLETED', summary: { usable: 2 }, completedAt: new Date() },
    });
    await t.prisma.generationJob.updateMany({
      where: { entityId: reportId },
      data: { status: 'SUCCEEDED', progress: 100 },
    });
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
    projectId = (
      await post('/projects', { name: 'Cat Facts', category: 'ANIMALS_NATURE' }).expect(201)
    ).body.id;
    itemId = (
      await post(`/projects/${projectId}/content-items`, { title: 'Why cats purr' }).expect(201)
    ).body.id;
  });

  it('builds a plan from the frozen rules and queues research with a versioned payload (AC-05.1)', async () => {
    const res = await post(`/content-items/${itemId}/research`, {
      extraQueries: ['purring frequency'],
    }).expect(202);
    const { report, job } = res.body;
    expect(report).toMatchObject({ status: 'QUEUED', topic: 'Why cats purr', riskLevel: 'MEDIUM' });
    expect(report.plan.queries).toContain('purring frequency');
    expect(report.plan.minSources).toBeGreaterThanOrEqual(2);
    expect(report.contextSnapshotId).toBeTruthy();
    expect(job).toMatchObject({ status: 'QUEUED', type: 'content.research' });

    expect(t.queue.jobs).toHaveLength(1);
    expect(t.queue.jobs[0]).toMatchObject({
      queue: 'content',
      name: 'content.research',
      payload: {
        schemaVersion: 1,
        ownerId,
        entityId: report.id,
        generationJobId: job.id,
        data: { reportId: report.id },
      },
    });
    const item = await get(`/content-items/${itemId}`).expect(200);
    expect(item.body.status).toBe('RESEARCHING');

    // Only one run at a time per item.
    const busy = await post(`/content-items/${itemId}/research`).expect(409);
    expect(busy.body.code).toBe('RESEARCH_IN_PROGRESS');
  });

  it("reads the user's own links, and a product video's official link, as sources", async () => {
    const bad = await post(`/content-items/${itemId}/research`, {
      sourceUrls: ['javascript:alert(1)'],
    });
    expect(bad.status).toBe(400);
    const dup = await post(`/content-items/${itemId}/research`, {
      sourceUrls: ['https://a.example.com/x', 'https://a.example.com/x'],
    });
    expect(dup.status).toBe(400);

    const product = (
      await post(`/projects/${projectId}/content-items`, {
        title: 'Trail X launch',
        mode: 'PRODUCT',
        brief: { product: { name: 'Trail X', ctaUrl: 'https://ridgeway.example.com/trail-x' } },
      }).expect(201)
    ).body.id;
    const { report } = (
      await post(`/content-items/${product}/research`, {
        sourceUrls: ['https://ridgeway.example.com/specs', 'https://ridgeway.example.com/trail-x'],
      }).expect(202)
    ).body;
    expect(report.plan.sourceUrls).toEqual([
      'https://ridgeway.example.com/specs',
      'https://ridgeway.example.com/trail-x',
    ]);
    // Other modes only read the links they are given.
    const plain = (await post(`/content-items/${itemId}/research`).expect(202)).body.report;
    expect(plain.plan.sourceUrls).toEqual([]);
  });

  it('marks the report failed and frees the item when the queue is down', async () => {
    t.queue.failing = true;
    await post(`/content-items/${itemId}/research`).expect(503);
    const list = await get(`/content-items/${itemId}/research-reports`).expect(200);
    expect(list.body[0]).toMatchObject({ status: 'FAILED' });
    const item = await get(`/content-items/${itemId}`).expect(200);
    expect(item.body.status).toBe('DRAFT');
  });

  it('shows sources with provenance and curates them with an audit trail (AC-05.2, P05-FE-03)', async () => {
    const { report } = (await post(`/content-items/${itemId}/research`).expect(202)).body;
    // Curation waits for the run to finish.
    await workerCompletes(report.id);

    const full = await get(`/research-reports/${report.id}`).expect(200);
    expect(full.body.status).toBe('COMPLETED');
    expect(full.body.sources).toHaveLength(3);
    for (const s of full.body.sources) {
      expect(s).toHaveProperty('url');
      expect(s).toHaveProperty('retrievedAt');
      expect(s).toHaveProperty('fingerprint');
      expect(s).toHaveProperty('status');
    }
    const wiki = full.body.sources.find((s: { site: string }) => s.site === 'wikipedia.org');

    const bad = await post(`/sources/${wiki.id}/actions`, { action: 'exclude', reason: '' });
    expect(bad.status).toBe(400);

    const ex = await post(`/sources/${wiki.id}/actions`, {
      action: 'exclude',
      reason: 'Wrong species',
    }).expect(200);
    expect(ex.body).toMatchObject({ excluded: true, exclusionReason: 'Wrong species' });
    const again = await post(`/sources/${wiki.id}/actions`, { action: 'exclude', reason: 'again' });
    expect(again.status).toBe(409);
    await post(`/sources/${wiki.id}/actions`, {
      action: 'include',
      reason: 'Checked again',
    }).expect(200);
    await post(`/sources/${wiki.id}/actions`, { action: 'flag', reason: 'Needs a check' }).expect(
      200,
    );

    const audit = await get(`/sources/${wiki.id}/audit`).expect(200);
    expect(audit.body.map((e: { action: string }) => e.action)).toEqual([
      'FLAG',
      'INCLUDE',
      'EXCLUDE',
    ]);
  });

  it('freezes immutable snapshot versions from the current curation (P05-BE-06)', async () => {
    const { report } = (await post(`/content-items/${itemId}/research`).expect(202)).body;
    const early = await post(`/research-reports/${report.id}/snapshots`);
    expect(early.status).toBe(409);
    await workerCompletes(report.id);

    const v1 = (await post(`/research-reports/${report.id}/snapshots`).expect(201)).body;
    expect(v1).toMatchObject({ version: 1, summary: { usable: 2 } });
    // Same curation, same snapshot.
    const same = (await post(`/research-reports/${report.id}/snapshots`).expect(201)).body;
    expect(same.id).toBe(v1.id);

    const full = await get(`/research-reports/${report.id}`).expect(200);
    const si = full.body.sources.find((s: { site: string }) => s.site === 'si.edu');
    await post(`/sources/${si.id}/actions`, {
      action: 'exclude',
      reason: 'Duplicate claim',
    }).expect(200);
    const v2 = (await post(`/research-reports/${report.id}/snapshots`).expect(201)).body;
    expect(v2.version).toBe(2);
    expect(v2.hash).not.toBe(v1.hash);

    const old = (await get(`/research-snapshots/${v1.id}`).expect(200)).body;
    expect(old.sources).toHaveLength(2); // v1 unchanged by the later exclusion
    const now = (await get(`/research-snapshots/${v2.id}`).expect(200)).body;
    expect(now.sources).toHaveLength(1);
    expect(now.summary.excluded).toBe(1);
  });

  it("hides another owner's reports, sources and snapshots (404)", async () => {
    const { report } = (await post(`/content-items/${itemId}/research`).expect(202)).body;
    await workerCompletes(report.id);
    const snap = (await post(`/research-reports/${report.id}/snapshots`).expect(201)).body;
    const source = await t.prisma.source.findFirstOrThrow({ where: { reportId: report.id } });

    await createUser(t.prisma, 'other@example.com');
    const other = await loginAgent(t.app, 'other@example.com');
    const oget = (p: string) => other.agent.get(`/api/v1${p}`);
    await oget(`/research-reports/${report.id}`).expect(404);
    await oget(`/research-snapshots/${snap.id}`).expect(404);
    await oget(`/sources/${source.id}/audit`).expect(404);
    await oget(`/content-items/${itemId}/research-reports`).expect(404);
    await other.agent
      .post(`/api/v1/sources/${source.id}/actions`)
      .set('x-csrf-token', other.csrf)
      .send({ action: 'exclude', reason: 'nope' })
      .expect(404);
    await other.agent
      .post(`/api/v1/content-items/${itemId}/research`)
      .set('x-csrf-token', other.csrf)
      .send({})
      .expect(404);
  });
});
