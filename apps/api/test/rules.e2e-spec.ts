import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

describe('Global rules, audiences & resolved context (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;

  const post = (path: string, body: object = {}) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const put = (path: string, body: object) =>
    agent.put(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const patch = (path: string, body: object) =>
    agent.patch(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const get = (path: string) => agent.get(`/api/v1${path}`);

  const newProject = async (extra: object = {}) =>
    (await post('/projects', { name: 'P', category: 'OTHER', ...extra }).expect(201)).body as {
      id: string;
    };

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDb(t.prisma);
    await createUser(t.prisma, 'owner@example.com');
    ({ agent, csrf } = await loginAgent(t.app, 'owner@example.com'));
  });

  it('returns default workspace settings and updates them', async () => {
    const d = await get('/settings/global').expect(200);
    expect(d.body).toMatchObject({ defaultLanguage: 'en', defaultDurationSec: 60 });
    const u = await patch('/settings/global', {
      channelName: 'My Channel',
      defaultDurationSec: 90,
    }).expect(200);
    expect(u.body).toMatchObject({ channelName: 'My Channel', defaultDurationSec: 90 });
    await patch('/settings/global', { defaultDurationSec: 5 }).expect(400);
    const pol = await get('/settings/platform-policy').expect(200);
    expect(pol.body.rules.verification.requireForFactual).toBe(true);
  });

  it('a project inherits workspace defaults and active global rules', async () => {
    await patch('/settings/global', { defaultDurationSec: 75, defaultVisualStyle: 'flat pastel' });
    const rs = await post('/content-rules', {
      name: 'House style',
      rules: {
        style: { bannedPhrases: ['smash that like'] },
        verification: { minSourcesPerClaim: 2 },
      },
    }).expect(201);
    expect(rs.body).toMatchObject({ active: false, latestVersion: 1 });
    const p = await newProject();

    let ctx = await get(`/projects/${p.id}/resolved-context`).expect(200);
    expect(ctx.body.rules.verification.minSourcesPerClaim).toBe(1); // inactive: not applied
    expect(ctx.body.defaults).toMatchObject({ durationSec: 75, visualStyle: 'flat pastel' });

    await post(`/content-rules/${rs.body.id}/activate`, { version: 1 }).expect(200);
    ctx = await get(`/projects/${p.id}/resolved-context`).expect(200);
    expect(ctx.body.rules.verification.minSourcesPerClaim).toBe(2);
    expect(ctx.body.rules.style.bannedPhrases).toEqual(['smash that like']);
    expect(ctx.body.provenance['verification.minSourcesPerClaim'].label).toBe(
      'Global: House style v1',
    );
    expect(ctx.body.layers.map((l: { kind: string }) => l.kind)).toEqual(['platform', 'global']);

    await post(`/content-rules/${rs.body.id}/deactivate`).expect(200);
    ctx = await get(`/projects/${p.id}/resolved-context`).expect(200);
    expect(ctx.body.rules.verification.minSourcesPerClaim).toBe(1);
  });

  it('versions rule sets immutably and activates a chosen version', async () => {
    const rs = await post('/content-rules', {
      name: 'R',
      rules: { style: { tone: 'calm' } },
    }).expect(201);
    const v2 = await post(`/content-rules/${rs.body.id}/versions`, {
      rules: { style: { tone: 'energetic' } },
      note: 'livelier',
      activate: true,
    }).expect(201);
    expect(v2.body).toMatchObject({ latestVersion: 2, active: true, activeVersion: 2 });
    expect(v2.body.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    expect(v2.body.versions[1].rules).toEqual({ style: { tone: 'calm' } });

    const p = await newProject();
    expect((await get(`/projects/${p.id}/resolved-context`)).body.rules.style.tone).toBe(
      'energetic',
    );
    await post(`/content-rules/${rs.body.id}/activate`, { version: 1 }).expect(200);
    expect((await get(`/projects/${p.id}/resolved-context`)).body.rules.style.tone).toBe('calm');
    await post(`/content-rules/${rs.body.id}/activate`, { version: 9 }).expect(404);
  });

  it('rejects rule sets and overrides that weaken mandatory policy', async () => {
    const bad = await post('/content-rules', {
      name: 'Lax',
      rules: { verification: { requireForFactual: false } },
    }).expect(422);
    expect(bad.body.code).toBe('POLICY_WEAKENING_REJECTED');
    expect(bad.body.details[0].path).toBe('verification.requireForFactual');

    // Unknown keys cannot sneak a bypass through.
    await post('/content-rules', { name: 'X', rules: { verification: { bypass: true } } }).expect(
      400,
    );

    const rs = await post('/content-rules', {
      name: 'Strict',
      rules: { verification: { minSourcesPerClaim: 3 } },
    }).expect(201);
    await post(`/content-rules/${rs.body.id}/activate`, { version: 1 }).expect(200);
    const p = await newProject();

    const weak = await put(`/projects/${p.id}/rule-override`, {
      override: { verification: { minSourcesPerClaim: 1 } },
    }).expect(422);
    expect(weak.body.code).toBe('OVERRIDE_WEAKENS_POLICY');
    expect(weak.body.details[0]).toMatchObject({
      path: 'verification.minSourcesPerClaim',
      enforced: 3,
    });

    const ok = await put(`/projects/${p.id}/rule-override`, {
      override: { verification: { minSourcesPerClaim: 4 }, style: { tone: 'playful' } },
      note: 'stricter',
    }).expect(200);
    expect(ok.body.current.version).toBe(1);
    await put(`/projects/${p.id}/rule-override`, { override: { style: { tone: 'dry' } } }).expect(
      200,
    );
    const hist = await get(`/projects/${p.id}/rule-override`).expect(200);
    expect(hist.body.history.map((h: { version: number }) => h.version)).toEqual([2, 1]);

    const ctx = await get(`/projects/${p.id}/resolved-context`).expect(200);
    expect(ctx.body.rules.verification.minSourcesPerClaim).toBe(3);
    expect(ctx.body.rules.style.tone).toBe('dry');
    expect(ctx.body.provenance['style.tone'].kind).toBe('project');
  });

  it('applies child-audience safety and validates audience assignment', async () => {
    const kids = await post('/audience-profiles', {
      name: 'Kids 6-10',
      ageMin: 6,
      ageMax: 10,
      tone: 'warm',
      readingLevel: 'grade 2',
    }).expect(201);
    expect(kids.body.current.rules.safety).toMatchObject({
      ageAppropriate: true,
      maxViolence: 'none',
    });
    await post('/audience-profiles', { name: 'Bad', ageMin: 12, ageMax: 8 }).expect(400);

    const p = await newProject({ audienceProfileId: kids.body.id });
    const ctx = await get(`/projects/${p.id}/resolved-context`).expect(200);
    expect(ctx.body.rules.safety).toMatchObject({ ageAppropriate: true, maxViolence: 'none' });
    expect(ctx.body.audience).toMatchObject({
      name: 'Kids 6-10',
      version: 1,
      readingLevel: 'grade 2',
    });
    expect(ctx.body.defaults.tone).toBe('warm');

    // A project override cannot relax the audience's safety.
    const weak = await put(`/projects/${p.id}/rule-override`, {
      override: { safety: { maxViolence: 'moderate' } },
    }).expect(422);
    expect(weak.body.details[0].path).toBe('safety.maxViolence');

    const v2 = await post(`/audience-profiles/${kids.body.id}/versions`, {
      ageMin: 6,
      ageMax: 10,
      tone: 'gentle',
    }).expect(201);
    expect(v2.body).toMatchObject({ latestVersion: 2, current: { tone: 'gentle' } });

    await agent
      .delete(`/api/v1/audience-profiles/${kids.body.id}`)
      .set('x-csrf-token', csrf)
      .expect(200);
    expect((await get('/audience-profiles')).body).toHaveLength(0);
    expect((await get('/audience-profiles?includeArchived=true')).body).toHaveLength(1);
    const archived = await post('/projects', {
      name: 'Q',
      category: 'OTHER',
      audienceProfileId: kids.body.id,
    }).expect(409);
    expect(archived.body.code).toBe('AUDIENCE_ARCHIVED');
    await post(`/audience-profiles/${kids.body.id}/restore`).expect(200);
  });

  it('snapshots are immutable and reproducible', async () => {
    const rs = await post('/content-rules', {
      name: 'R',
      rules: { style: { tone: 'calm' } },
    }).expect(201);
    await post(`/content-rules/${rs.body.id}/activate`, { version: 1 });
    const p = await newProject();
    const s1 = await post(`/projects/${p.id}/context-snapshots`, { purpose: 'script' }).expect(201);
    const s2 = await post(`/projects/${p.id}/context-snapshots`, { purpose: 'script' }).expect(201);
    expect(s1.body.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(s2.body.hash).toBe(s1.body.hash);

    await post(`/content-rules/${rs.body.id}/versions`, {
      rules: { style: { tone: 'loud' } },
      activate: true,
    });
    const s3 = await post(`/projects/${p.id}/context-snapshots`, { purpose: 'script' }).expect(201);
    expect(s3.body.hash).not.toBe(s1.body.hash);

    const old = await get(`/context-snapshots/${s1.body.id}`).expect(200);
    expect(old.body.context.rules.style.tone).toBe('calm');
    expect(old.body.hash).toBe(s1.body.hash);
    expect(old.body.platformVersion).toMatch(/^platform-/);
  });

  it('hides other owners rules, audiences, overrides and snapshots (404)', async () => {
    const rs = await post('/content-rules', { name: 'Mine' }).expect(201);
    const aud = await post('/audience-profiles', { name: 'Mine' }).expect(201);
    const p = await newProject();
    const snap = await post(`/projects/${p.id}/context-snapshots`, { purpose: 'x' }).expect(201);

    await createUser(t.prisma, 'other@example.com');
    const other = await loginAgent(t.app, 'other@example.com');
    const og = (path: string) => other.agent.get(`/api/v1${path}`);
    const op = (path: string, body: object = {}) =>
      other.agent.post(`/api/v1${path}`).set('x-csrf-token', other.csrf).send(body);

    await og(`/content-rules/${rs.body.id}`).expect(404);
    await op(`/content-rules/${rs.body.id}/activate`, { version: 1 }).expect(404);
    await og(`/audience-profiles/${aud.body.id}`).expect(404);
    await og(`/projects/${p.id}/resolved-context`).expect(404);
    await og(`/context-snapshots/${snap.body.id}`).expect(404);
    await other.agent
      .put(`/api/v1/projects/${p.id}/rule-override`)
      .set('x-csrf-token', other.csrf)
      .send({ override: {} })
      .expect(404);
    const cross = await op('/projects', {
      name: 'X',
      category: 'OTHER',
      audienceProfileId: aud.body.id,
    });
    expect(cross.status).toBe(404);
    expect((await og('/content-rules')).body).toHaveLength(0);
  });
});
