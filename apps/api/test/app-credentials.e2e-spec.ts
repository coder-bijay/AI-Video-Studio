import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

/** Phase 24: an admin enters each platform's app keys in the app; nobody else can. */
describe('Platform app keys (e2e)', () => {
  let t: TestApp;
  let admin: { agent: Agent; csrf: string };
  let other: { agent: Agent; csrf: string };
  const put = (who: typeof admin, path: string, body: object) =>
    who.agent.put(`/api/v1${path}`).set('x-csrf-token', who.csrf).send(body);

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDb(t.prisma);
    await createUser(t.prisma, 'first@example.com');
    await createUser(t.prisma, 'second@example.com');
    admin = await loginAgent(t.app, 'first@example.com');
    other = await loginAgent(t.app, 'second@example.com');
  });

  it('the first account is the admin when ADMIN_EMAILS is empty', async () => {
    expect((await admin.agent.get('/api/v1/auth/me').expect(200)).body.user.isAdmin).toBe(true);
    expect((await other.agent.get('/api/v1/auth/me').expect(200)).body.user.isAdmin).toBe(false);
  });

  it('saves keys encrypted, never returns the secret, and shows where each platform’s keys come from', async () => {
    const before = (await admin.agent.get('/api/v1/social-app-credentials').expect(200)).body as {
      platform: string;
      source: string;
      redirectUri: string;
      envNames: string[];
    }[];
    expect(before.map((c) => [c.platform, c.source])).toEqual([
      ['YOUTUBE', 'none'],
      ['INSTAGRAM', 'none'],
      ['TIKTOK', 'none'],
    ]);
    expect(new URL(before[2]!.redirectUri).pathname).toBe('/integrations/callback/tiktok');
    expect(before[2]!.envNames).toEqual(['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET']);

    const saved = (
      await put(admin, '/social-app-credentials/tiktok', {
        clientId: 'aw1234client',
        clientSecret: 'super-secret-value-123',
      }).expect(200)
    ).body as { source: string; clientId: string; hasSecret: boolean };
    expect(saved).toMatchObject({ source: 'saved', clientId: 'aw1234client', hasSecret: true });

    const listed = (await admin.agent.get('/api/v1/social-app-credentials').expect(200)).text;
    expect(listed).not.toContain('super-secret-value-123');
    const row = await t.prisma.platformAppCredential.findUniqueOrThrow({
      where: { platform: 'TIKTOK' },
    });
    expect(row.clientSecretEnc).not.toContain('super-secret-value-123');
    const platforms = (await admin.agent.get('/api/v1/social-platforms').expect(200)).body as {
      platform: string;
      keySource: string;
    }[];
    expect(platforms.find((p) => p.platform === 'TIKTOK')?.keySource).toBe('saved');

    await admin.agent
      .delete('/api/v1/social-app-credentials/tiktok')
      .set('x-csrf-token', admin.csrf)
      .expect(204);
    expect(await t.prisma.platformAppCredential.count()).toBe(0);
  });

  it('only an admin can read or change the keys, and bad input is refused', async () => {
    await other.agent.get('/api/v1/social-app-credentials').expect(403);
    await put(other, '/social-app-credentials/youtube', {
      clientId: 'client-id-1',
      clientSecret: 'secret-secret',
    }).expect(403);
    await other.agent
      .delete('/api/v1/social-app-credentials/youtube')
      .set('x-csrf-token', other.csrf)
      .expect(403);
    await put(admin, '/social-app-credentials/youtube', {
      clientId: 'x',
      clientSecret: 'y',
    }).expect(400);
    await put(admin, '/social-app-credentials/myspace', {
      clientId: 'client-id-1',
      clientSecret: 'secret-secret',
    }).expect(400);
    expect(await t.prisma.platformAppCredential.count()).toBe(0);
  });
});
