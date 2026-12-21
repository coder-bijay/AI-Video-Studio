import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

/**
 * Security sweep over every registered route (P14-QA-02). New routes are covered automatically:
 * - signed out, every route except the public ones is refused (401, or 403 from CSRF on writes);
 * - signed in as another user, every route given the first owner's real ids answers 400 or 404:
 *   never 2xx (data from someone else) and never 5xx (a crash someone could probe).
 */
describe('Security sweep (e2e)', () => {
  let t: TestApp;
  const PUBLIC = new Set([
    'GET /auth/csrf',
    'POST /auth/login',
    'POST /auth/refresh',
    'POST /auth/logout',
    'GET /health',
    'GET /health/ready',
  ]);
  /** Server-wide settings only an admin may touch (Phase 24): anyone else gets 403 (or 400 first). */
  const ADMIN = new Set([
    'GET /social-app-credentials',
    'PUT /social-app-credentials/:platform',
    'DELETE /social-app-credentials/:platform',
  ]);
  /** Routes that are global (no owner data) or only touch the caller's own records. */
  const SELF = new Set([
    'GET /auth/me',
    'PATCH /users/me',
    'GET /jobs',
    'GET /projects',
    'POST /projects',
    'GET /audience-profiles',
    'POST /audience-profiles',
    'GET /motorcycles',
    'POST /motorcycles',
    'GET /settings/global',
    'PATCH /settings/global',
    'GET /settings/platform-policy',
    'GET /content-rules',
    'POST /content-rules',
    'POST /assets/upload-url',
    'POST /assets/confirm',
    'GET /assets',
    'GET /voices',
    'GET /voices/kids',
    'GET /video-render-options',
    'GET /social-platforms',
    'GET /social-accounts',
    'POST /social-accounts/:platform/callback',
    'GET /publish-jobs',
    'GET /publish-jobs/stats',
    'POST /publish-jobs/stats/refresh',
    'GET /dashboard',
    'GET /notifications',
    'POST /notifications/read',
    'GET /usage',
    'GET /ops/metrics',
    'GET /ops/dead-letters',
  ]);

  let routes: { method: string; path: string }[] = [];
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp();
    const inst = t.app.getHttpAdapter().getInstance() as {
      router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] };
    };
    routes = inst.router.stack
      .flatMap((l) =>
        l.route
          ? Object.keys(l.route.methods).map((m) => ({
              method: m.toUpperCase(),
              path: (l.route?.path ?? '').replace(/^\/api\/v1/, ''),
            }))
          : [],
      )
      .filter((r) => r.path.startsWith('/') && r.method !== 'ACL');
    await resetDb(t.prisma);

    // Owner A's data, one record per kind of id the routes take.
    const a = await createUser(t.prisma, 'a@example.com');
    const owner = a.id;
    const project = await t.prisma.project.create({
      data: { ownerId: owner, name: 'A', category: 'ANIMALS_NATURE' },
    });
    const item = await t.prisma.contentItem.create({
      data: {
        ownerId: owner,
        projectId: project.id,
        title: 'A item',
        category: 'ANIMALS_NATURE',
        contentType: 'FACTUAL',
      },
    });
    const conversation = await t.prisma.conversation.create({
      data: { ownerId: owner, projectId: project.id, title: 'A chat' },
    });
    const message = await t.prisma.message.create({
      data: { ownerId: owner, conversationId: conversation.id, role: 'USER', content: 'hi' },
    });
    const report = await t.prisma.researchReport.create({
      data: { ownerId: owner, contentItemId: item.id, topic: 't', riskLevel: 'LOW', plan: {} },
    });
    const rsnap = await t.prisma.researchSnapshot.create({
      data: {
        ownerId: owner,
        reportId: report.id,
        version: 1,
        sources: [],
        summary: {},
        hash: 'h',
      },
    });
    const source = await t.prisma.source.create({
      data: {
        ownerId: owner,
        reportId: report.id,
        url: 'https://example.com',
        normalizedUrl: 'https://example.com',
        fingerprint: 'f',
        site: 'example.com',
        retrievedAt: new Date(),
        status: 'OK',
        query: 'q',
        provider: 'mock',
      },
    });
    const claim = await t.prisma.factClaim.create({
      data: {
        ownerId: owner,
        reportId: report.id,
        researchSnapshotId: rsnap.id,
        text: 'Cats purr',
        normalized: 'cats purr',
        status: 'VERIFIED',
        autoStatus: 'VERIFIED',
        riskLevel: 'LOW',
      },
    });
    const vsnap = await t.prisma.verificationSnapshot.create({
      data: {
        ownerId: owner,
        reportId: report.id,
        contentItemId: item.id,
        researchSnapshotId: rsnap.id,
        version: 1,
        claims: [],
        claimsHash: 'h',
        policyVersion: '1',
        passed: true,
        issues: [],
      },
    });
    const ctx = await t.prisma.contextSnapshot.create({
      data: {
        ownerId: owner,
        projectId: project.id,
        purpose: 'script',
        platformVersion: '1',
        layers: {},
        context: {},
        hash: 'h',
      },
    });
    const rules = await t.prisma.contentRuleSet.create({ data: { ownerId: owner, name: 'R' } });
    const audience = await t.prisma.audienceProfile.create({
      data: { ownerId: owner, name: 'Kids' },
    });
    const moto = await t.prisma.motorcycle.create({
      data: { ownerId: owner, make: 'M', model: 'X', year: 2024 },
    });
    const script = await t.prisma.script.create({
      data: { ownerId: owner, contentItemId: item.id, language: 'en', latestVersion: 1 },
    });
    const version = await t.prisma.scriptVersion.create({
      data: {
        ownerId: owner,
        scriptId: script.id,
        version: 1,
        language: 'en',
        origin: 'GENERATED',
        content: {},
        contentHash: 'h',
        claimIds: [],
        durationSec: 30,
        notes: [],
      },
    });
    const asset = await t.prisma.asset.create({
      data: {
        ownerId: owner,
        kind: 'IMAGE',
        origin: 'UPLOADED',
        status: 'READY',
        storageKey: 'k',
        mimeType: 'image/png',
        title: 'a',
        license: 'own',
      },
    });
    const video = await t.prisma.video.create({
      data: {
        ownerId: owner,
        contentItemId: item.id,
        scriptVersionId: version.id,
        revision: 1,
        language: 'en',
        mode: 'TEMPLATE',
        status: 'READY',
        settings: {},
        checksum: 'a'.repeat(64),
      },
    });
    const account = await t.prisma.socialAccount.create({
      data: {
        ownerId: owner,
        projectId: project.id,
        platform: 'YOUTUBE',
        remoteId: 'r',
        displayName: 'A',
        scopes: [],
      },
    });
    const short = await t.prisma.videoShort.create({
      data: {
        ownerId: owner,
        videoId: video.id,
        title: '',
        fromScene: 0,
        toScene: 0,
        startSec: 0,
        endSec: 5,
      },
    });
    const approval = await t.prisma.approval.create({
      data: {
        ownerId: owner,
        contentItemId: item.id,
        videoId: video.id,
        revision: 1,
        checksum: 'a'.repeat(64),
        decision: 'APPROVED',
        comment: '',
        reviewerId: owner,
      },
    });
    const preq = await t.prisma.publishRequest.create({
      data: {
        ownerId: owner,
        videoId: video.id,
        revision: 1,
        checksum: 'a'.repeat(64),
        approvalId: approval.id,
        idempotencyKey: crypto.randomUUID(),
        payloadHash: 'h',
      },
    });
    const pjob = await t.prisma.publishJob.create({
      data: {
        ownerId: owner,
        requestId: preq.id,
        contentItemId: item.id,
        videoId: video.id,
        revision: 1,
        checksum: 'a'.repeat(64),
        approvalId: approval.id,
        socialAccountId: account.id,
        platform: 'YOUTUBE',
        metadata: {},
        status: 'FAILED',
        marker: 'uvs0000000000000000',
      },
    });
    const job = await t.prisma.generationJob.create({
      data: {
        ownerId: owner,
        type: 'video.render',
        entityType: 'video',
        entityId: video.id,
        status: 'QUEUED',
        correlationId: 'c',
      },
    });
    Object.assign(ids, {
      projects: project.id,
      'content-items': item.id,
      conversations: conversation.id,
      messages: message.id,
      'research-reports': report.id,
      'research-snapshots': rsnap.id,
      sources: source.id,
      claims: claim.id,
      'verification-snapshots': vsnap.id,
      'context-snapshots': ctx.id,
      'content-rules': rules.id,
      'audience-profiles': audience.id,
      motorcycles: moto.id,
      scripts: script.id,
      'script-versions': version.id,
      assets: asset.id,
      videos: video.id,
      shorts: short.id,
      'social-accounts': account.id,
      'publish-jobs': pjob.id,
      jobs: job.id,
    });
    await createUser(t.prisma, 'b@example.com');
  });
  afterAll(async () => {
    await t.close();
  });

  /** Fills each `:param` with owner A's id for the resource named just before it. */
  const fill = (path: string) => {
    const parts = path.split('/');
    return parts
      .map((p, i) => {
        if (!p.startsWith(':')) return p;
        const name = p.slice(1);
        if (name === 'platform') return 'youtube';
        if (name === 'revision') return '1';
        if (name === 'scene') return '0';
        if (name === 'role') return 'VISUAL';
        if (name === 'queue') return 'video';
        if (name === 'messageId') return ids.messages ?? '';
        if (parts[i - 1] === 'dead-letters') return '1';
        return ids[parts[i - 1] ?? ''] ?? ids[parts[i - 2] ?? ''] ?? crypto.randomUUID();
      })
      .join('/');
  };

  it('finds the routes it sweeps', () => {
    expect(routes.length).toBeGreaterThan(100);
    expect(routes.some((r) => r.path === '/videos/:id/publish')).toBe(true);
  });

  it('refuses every non-public route without a session', async () => {
    const leaks: string[] = [];
    for (const r of routes) {
      const key = `${r.method} ${r.path}`;
      if (PUBLIC.has(key)) continue;
      const res = await request(t.app.getHttpServer())
        [r.method.toLowerCase() as 'get'](`/api/v1${fill(r.path)}`)
        .send({});
      // Unsafe methods meet the CSRF check first (403); both refuse before any handler runs.
      const ok = r.method === 'GET' ? [401] : [401, 403];
      if (!ok.includes(res.status)) leaks.push(`${key} → ${String(res.status)}`);
    }
    expect(leaks).toEqual([]);
  });

  it('never shows or changes another owner’s data, and never crashes', async () => {
    const { agent, csrf } = await loginAgent(t.app, 'b@example.com');
    const problems: string[] = [];
    for (const r of routes) {
      const key = `${r.method} ${r.path}`;
      if (PUBLIC.has(key) || SELF.has(key) || r.path.endsWith('/events')) continue;
      const res = await agent[r.method.toLowerCase() as 'get'](`/api/v1${fill(r.path)}`)
        .set('x-csrf-token', csrf)
        .send({});
      const expected = ADMIN.has(key) ? [400, 403] : [400, 404];
      if (!expected.includes(res.status))
        problems.push(`${key} → ${String(res.status)} ${JSON.stringify(res.body).slice(0, 120)}`);
    }
    expect(problems).toEqual([]);
    // Owner A's records are untouched.
    expect(
      (await t.prisma.generationJob.findUniqueOrThrow({ where: { id: ids.jobs ?? '' } })).status,
    ).toBe('QUEUED');
    expect(
      (await t.prisma.project.findUniqueOrThrow({ where: { id: ids.projects ?? '' } })).status,
    ).toBe('ACTIVE');
  });

  it('streams job events only to the owner', async () => {
    const { agent } = await loginAgent(t.app, 'b@example.com');
    await agent.get(`/api/v1/jobs/${ids.jobs ?? ''}/events`).expect(404);
  });
});
