import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cookieNames } from '../src/auth/cookies.js';
import { TokenService } from '../src/auth/token.service.js';
import {
  cookieValue,
  createTestApp,
  createUser,
  csrfAgent,
  loginAgent,
  resetDb,
  TEST_PASSWORD,
  type TestApp,
} from './helpers.js';

const names = cookieNames(false);

describe('Auth (e2e)', () => {
  let t: TestApp;
  let userId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDb(t.prisma);
    userId = (await createUser(t.prisma, 'owner@example.com')).id;
  });

  it('rejects protected routes without a session', async () => {
    const res = await request(t.app.getHttpServer()).get('/api/v1/auth/me').expect(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
    expect(res.body.requestId).toBeTruthy();
  });

  it('requires a CSRF token for login', async () => {
    const res = await request(t.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'owner@example.com', password: TEST_PASSWORD })
      .expect(403);
    expect(res.body.code).toBe('CSRF_INVALID');
  });

  it('rejects a CSRF header that does not match the cookie', async () => {
    const { agent } = await csrfAgent(t.app);
    await agent
      .post('/api/v1/auth/login')
      .set('x-csrf-token', 'x'.repeat(43))
      .send({ email: 'owner@example.com', password: TEST_PASSWORD })
      .expect(403);
  });

  it('gives the same error for a wrong password and an unknown email', async () => {
    const { agent, csrf } = await csrfAgent(t.app);
    const a = await agent
      .post('/api/v1/auth/login')
      .set('x-csrf-token', csrf)
      .send({ email: 'owner@example.com', password: 'wrong-password-123' })
      .expect(401);
    const b = await agent
      .post('/api/v1/auth/login')
      .set('x-csrf-token', csrf)
      .send({ email: 'nobody@example.com', password: 'wrong-password-123' })
      .expect(401);
    expect(a.body.message).toBe(b.body.message);
  });

  it('validates the login body', async () => {
    const { agent, csrf } = await csrfAgent(t.app);
    const res = await agent
      .post('/api/v1/auth/login')
      .set('x-csrf-token', csrf)
      .send({ email: 'not-an-email' })
      .expect(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('logs in with HttpOnly cookies and returns the profile without secrets', async () => {
    const { agent, csrf } = await csrfAgent(t.app);
    const res = await agent
      .post('/api/v1/auth/login')
      .set('x-csrf-token', csrf)
      .send({ email: 'OWNER@example.com', password: TEST_PASSWORD })
      .expect(200);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    const at = cookies.find((c) => c.startsWith(`${names.access}=`));
    const rt = cookies.find((c) => c.startsWith(`${names.refresh}=`));
    expect(at).toMatch(/HttpOnly/);
    expect(rt).toMatch(/HttpOnly/);
    expect(at).toMatch(/SameSite=Lax/);
    const me = await agent.get('/api/v1/auth/me').expect(200);
    expect(me.body.user).toMatchObject({ id: userId, email: 'owner@example.com' });
    expect(JSON.stringify(me.body)).not.toContain('passwordHash');
  });

  it('rotates the refresh token on refresh', async () => {
    const { agent, csrf } = await csrfAgent(t.app);
    const login = await agent
      .post('/api/v1/auth/login')
      .set('x-csrf-token', csrf)
      .send({ email: 'owner@example.com', password: TEST_PASSWORD });
    const rt1 = cookieValue(login.headers['set-cookie'], names.refresh);
    const r = await agent.post('/api/v1/auth/refresh').set('x-csrf-token', csrf).expect(200);
    const rt2 = cookieValue(r.headers['set-cookie'], names.refresh);
    expect(rt1).toBeTruthy();
    expect(rt2).toBeTruthy();
    expect(rt2).not.toBe(rt1);
    await agent.get('/api/v1/auth/me').expect(200);
  });

  it('survives concurrent refreshes with the same token (two tabs)', async () => {
    const { agent, csrf } = await loginAgent(t.app, 'owner@example.com');
    const [a, b] = await Promise.all([
      agent.post('/api/v1/auth/refresh').set('x-csrf-token', csrf),
      agent.post('/api/v1/auth/refresh').set('x-csrf-token', csrf),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    await agent.get('/api/v1/auth/me').expect(200);
  });

  it('logs out: revokes the session server-side and clears cookies', async () => {
    const { agent, csrf } = await loginAgent(t.app, 'owner@example.com');
    const before = await agent.get('/api/v1/auth/me').expect(200);
    expect(before.body.user.id).toBe(userId);
    const res = await agent.post('/api/v1/auth/logout').set('x-csrf-token', csrf).expect(204);
    expect(cookieValue(res.headers['set-cookie'], names.access)).toBe('');
    await agent.get('/api/v1/auth/me').expect(401);
    const session = await t.prisma.session.findFirst({ where: { userId } });
    expect(session?.revokedAt).not.toBeNull();
    expect(session?.revokeReason).toBe('logout');
  });

  it('rejects a still-valid access JWT once its session is revoked', async () => {
    const { agent } = await loginAgent(t.app, 'owner@example.com');
    await t.prisma.session.updateMany({ where: { userId }, data: { revokedAt: new Date() } });
    await agent.get('/api/v1/auth/me').expect(401);
  });

  it('rejects expired and tampered access tokens', async () => {
    await loginAgent(t.app, 'owner@example.com');
    const session = await t.prisma.session.findFirstOrThrow({ where: { userId } });
    const tokens = t.app.get(TokenService);
    const expired = await tokens.signAccess(
      { userId, sessionId: session.id },
      new Date(Date.now() - 2 * 3600 * 1000),
    );
    await request(t.app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', `${names.access}=${expired}`)
      .expect(401);
    const valid = await tokens.signAccess({ userId, sessionId: session.id });
    const tampered = `${valid.slice(0, -4)}AAAA`;
    await request(t.app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', `${names.access}=${tampered}`)
      .expect(401);
    await request(t.app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', `${names.access}=${valid}`)
      .expect(200);
  });

  it('updates the display name for the current user only', async () => {
    const { agent, csrf } = await loginAgent(t.app, 'owner@example.com');
    const res = await agent
      .patch('/api/v1/users/me')
      .set('x-csrf-token', csrf)
      .send({ displayName: 'Renamed' })
      .expect(200);
    expect(res.body.user.displayName).toBe('Renamed');
  });

  it('rate-limits login attempts per IP', async () => {
    const previous = process.env.AUTH_RATE_LIMIT_PER_MIN;
    process.env.AUTH_RATE_LIMIT_PER_MIN = '3';
    try {
      const { agent, csrf } = await csrfAgent(t.app);
      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) {
        const r = await agent
          .post('/api/v1/auth/login')
          .set('x-csrf-token', csrf)
          .send({ email: 'owner@example.com', password: 'wrong-password-123' });
        statuses.push(r.status);
        if (r.status === 429) expect(r.body.code).toBe('RATE_LIMITED');
      }
      expect(statuses).toContain(429);
    } finally {
      process.env.AUTH_RATE_LIMIT_PER_MIN = previous;
    }
  });
});
