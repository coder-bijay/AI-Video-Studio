import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SessionService } from '../src/auth/session.service.js';
import { createTestApp, createUser, resetDb, type TestApp } from './helpers.js';

/** Refresh-token rotation and reuse detection against the real database, with a controlled clock. */
describe('SessionService (integration)', () => {
  let t: TestApp;
  let sessions: SessionService;
  let userId: string;

  beforeAll(async () => {
    t = await createTestApp();
    sessions = t.app.get(SessionService);
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDb(t.prisma);
    userId = (await createUser(t.prisma, 'owner@example.com')).id;
  });

  const at = (base: Date, sec: number) => new Date(base.getTime() + sec * 1000);

  it('allows a rotated token again inside the grace window (refresh race)', async () => {
    const t0 = new Date();
    const s = await sessions.create(userId, 'ua', t0);
    await sessions.refresh(s.refreshToken, at(t0, 1));
    const again = await sessions.refresh(
      s.refreshToken,
      at(t0, 1 + t.config.REFRESH_REUSE_GRACE_SEC - 1),
    );
    expect(again.auth.sessionId).toBe(s.auth.sessionId);
  });

  it('revokes the whole session when a rotated token is replayed after the grace window', async () => {
    const t0 = new Date();
    const s = await sessions.create(userId, 'ua', t0);
    const next = await sessions.refresh(s.refreshToken, at(t0, 1));
    await expect(
      sessions.refresh(s.refreshToken, at(t0, 2 + t.config.REFRESH_REUSE_GRACE_SEC)),
    ).rejects.toMatchObject({ status: 401 });
    const row = await t.prisma.session.findUniqueOrThrow({ where: { id: s.auth.sessionId } });
    expect(row.revokeReason).toBe('refresh_token_reuse');
    // The legitimate holder's newer token is now dead too.
    await expect(sessions.refresh(next.refreshToken, at(t0, 30))).rejects.toMatchObject({
      status: 401,
    });
  });

  it('rejects refresh after the absolute session lifetime', async () => {
    const t0 = new Date();
    const s = await sessions.create(userId, 'ua', t0);
    await expect(
      sessions.refresh(s.refreshToken, at(t0, t.config.SESSION_MAX_AGE_SEC + 1)),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('rejects unknown and missing tokens', async () => {
    await expect(sessions.refresh('not-a-real-token')).rejects.toMatchObject({ status: 401 });
    await expect(sessions.refresh(undefined)).rejects.toMatchObject({ status: 401 });
  });

  it('stores only a hash of the refresh token', async () => {
    const s = await sessions.create(userId, 'ua');
    const rows = await t.prisma.refreshToken.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).not.toContain(s.refreshToken);
    expect(rows[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });
});
