import { sealTokens, TokenCipher } from '@uvs/publishing-core';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

describe('Social accounts (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;
  let ownerId: string;
  let projectId: string;
  const post = (path: string, body: object = {}) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const get = (path: string) => agent.get(`/api/v1${path}`);

  /** The platform redirects back with ?code&state; our callback page posts them to the API. */
  async function connect(platform: string, code?: string) {
    const { authorizeUrl } = (
      await post(`/projects/${projectId}/social-accounts/${platform}/connect`).expect(200)
    ).body as {
      authorizeUrl: string;
    };
    const url = new URL(authorizeUrl);
    expect(url.pathname).toBe(`/integrations/callback/${platform.toLowerCase()}`);
    const state = url.searchParams.get('state') ?? '';
    return { state, code: code ?? url.searchParams.get('code') ?? '' };
  }

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDb(t.prisma);
    ownerId = (await createUser(t.prisma, 'owner@example.com')).id;
    ({ agent, csrf } = await loginAgent(t.app, 'owner@example.com'));
    projectId = (
      await t.prisma.project.create({
        data: { ownerId, name: 'Cat Facts', category: 'ANIMALS_NATURE' },
      })
    ).id;
  });

  it('documents each platform’s requirements and capabilities (P11-FE-02, AC-11.4)', async () => {
    const list = (await get('/social-platforms').expect(200)).body as {
      platform: string;
      configured: boolean;
      requiredScopes: string[];
      requirements: string[];
      capabilities: { maxDurationSec: number };
      redirectUri: string;
    }[];
    expect(list.map((p) => p.platform)).toEqual(['YOUTUBE', 'INSTAGRAM', 'TIKTOK']);
    // The exact callback to register in each developer console.
    expect(list.map((p) => new URL(p.redirectUri).pathname)).toEqual([
      '/integrations/callback/youtube',
      '/integrations/callback/instagram',
      '/integrations/callback/tiktok',
    ]);
    for (const p of list) {
      expect(p.configured).toBe(true);
      expect(p.requiredScopes.length).toBeGreaterThan(0);
      expect(p.requirements.length).toBeGreaterThan(0);
    }
    expect(JSON.stringify(list)).not.toMatch(/secret/i);
  });

  it('connects with a single-use state and stores tokens only encrypted (AC-11.1, AC-11.2)', async () => {
    const { state, code } = await connect('youtube');
    const acct = (await post('/social-accounts/youtube/callback', { code, state }).expect(201))
      .body;
    expect(acct).toMatchObject({ platform: 'YOUTUBE', status: 'CONNECTED', missingScopes: [] });
    expect(JSON.stringify(acct)).not.toMatch(/mock-access|mock-refresh|TokenEnc/);

    const row = await t.prisma.socialAccount.findUniqueOrThrow({ where: { id: acct.id } });
    expect(row.accessTokenEnc).toMatch(/^enc:v1:/);
    expect(row.refreshTokenEnc).toMatch(/^enc:v1:/);
    expect(JSON.stringify(row)).not.toContain('mock-access');
    const state1 = await t.prisma.oAuthState.findFirstOrThrow();
    expect(state1.stateHash).not.toBe(state); // only the hash is stored

    // Replaying the state fails.
    expect(
      (await post('/social-accounts/youtube/callback', { code, state }).expect(400)).body.code,
    ).toBe('OAUTH_STATE_INVALID');
    // Reconnecting the same channel updates the same row.
    const again = await connect('youtube');
    await post('/social-accounts/youtube/callback', again).expect(201);
    expect(await t.prisma.socialAccount.count()).toBe(1);
    const list = (await get('/social-accounts').expect(200)).body as unknown[];
    expect(list).toHaveLength(1);
  });

  it('rejects states from another user, another platform, expired ones and declined consent', async () => {
    const a = await connect('tiktok');
    // Wrong platform.
    await post('/social-accounts/youtube/callback', a).expect(400);
    // Another user cannot finish my connection.
    await createUser(t.prisma, 'other@example.com');
    const o = await loginAgent(t.app, 'other@example.com');
    await o.agent
      .post('/api/v1/social-accounts/tiktok/callback')
      .set('x-csrf-token', o.csrf)
      .send(a)
      .expect(400);
    // Expired.
    const b = await connect('tiktok');
    await t.prisma.oAuthState.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await post('/social-accounts/tiktok/callback', b).expect(400);
    // Declined at the platform.
    const c = await connect('tiktok');
    const declined = await post('/social-accounts/tiktok/callback', {
      state: c.state,
      error: 'access_denied',
      errorDescription: 'The user denied the request',
    }).expect(400);
    expect(declined.body.code).toBe('OAUTH_DECLINED');
    await post('/social-accounts/tiktok/callback', { state: c.state }).expect(400);
    await post(`/projects/${projectId}/social-accounts/myspace/connect`).expect(400);
    expect(await t.prisma.socialAccount.count()).toBe(0);
  });

  it('shows missing permissions (AC-11.3)', async () => {
    const { state } = await connect('instagram');
    const acct = (
      await post('/social-accounts/instagram/callback', { state, code: 'mock-limited-1' }).expect(
        201,
      )
    ).body;
    expect(acct.status).toBe('NEEDS_PERMISSIONS');
    expect(acct.missingScopes).toEqual([
      { scope: 'instagram_business_content_publish', label: 'Publish Reels' },
    ]);
  });

  it('refreshes expiring tokens, flags revoked access and disconnects (P11-QA-02)', async () => {
    const { state, code } = await connect('tiktok');
    const acct = (await post('/social-accounts/tiktok/callback', { state, code }).expect(201)).body;
    const before = await t.prisma.socialAccount.findUniqueOrThrow({ where: { id: acct.id } });

    // About to expire: the health check refreshes it.
    await t.prisma.socialAccount.update({
      where: { id: acct.id },
      data: { tokenExpiresAt: new Date(Date.now() + 60_000) },
    });
    const checked = (await post(`/social-accounts/${acct.id}/check`).expect(200)).body;
    expect(checked.status).toBe('CONNECTED');
    expect(checked.limits.privacy).toContain('SELF_ONLY');
    const after = await t.prisma.socialAccount.findUniqueOrThrow({ where: { id: acct.id } });
    expect(after.accessTokenEnc).not.toBe(before.accessTokenEnc);
    expect(after.tokenExpiresAt?.getTime()).toBeGreaterThan(Date.now() + 30 * 60_000);

    // The user revoked our access on TikTok: the refresh fails and the account says so.
    const cipher = new TokenCipher(process.env.ENCRYPTION_KEY ?? '');
    const sealed = sealTokens(
      cipher,
      { ownerId, platform: 'TIKTOK', remoteId: after.remoteId },
      {
        accessToken: 'mock-access-x',
        refreshToken: 'mock-refresh-revoked',
        expiresAt: new Date(Date.now() - 1000),
        refreshExpiresAt: null,
        scopes: after.scopes,
      },
    );
    await t.prisma.socialAccount.update({ where: { id: acct.id }, data: sealed });
    const revoked = (await post(`/social-accounts/${acct.id}/check`).expect(200)).body;
    expect(revoked.status).toBe('REVOKED');
    expect(revoked.lastError).toMatch(/reconnect/);

    // Another owner sees nothing.
    await createUser(t.prisma, 'other@example.com');
    const o = await loginAgent(t.app, 'other@example.com');
    await o.agent
      .post(`/api/v1/social-accounts/${acct.id}/check`)
      .set('x-csrf-token', o.csrf)
      .expect(404);
    await o.agent
      .delete(`/api/v1/social-accounts/${acct.id}`)
      .set('x-csrf-token', o.csrf)
      .expect(404);

    await agent.delete(`/api/v1/social-accounts/${acct.id}`).set('x-csrf-token', csrf).expect(204);
    const gone = await t.prisma.socialAccount.findUniqueOrThrow({ where: { id: acct.id } });
    expect(gone).toMatchObject({
      status: 'DISCONNECTED',
      accessTokenEnc: null,
      refreshTokenEnc: null,
    });
    expect((await get('/social-accounts').expect(200)).body).toEqual([]);
    await post(`/social-accounts/${acct.id}/check`).expect(404);
  });
});
