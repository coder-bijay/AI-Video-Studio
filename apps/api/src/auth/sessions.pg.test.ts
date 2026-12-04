/**
 * Phase 1 — the session store against a real Postgres (row locking, compare-and-swap,
 * timestamp precision, cascades). The in-memory tests in sessions.test.ts cover the
 * policy; these prove the SQL does what the policy assumes.
 *
 * Runs only when TEST_DATABASE_URL points at a migrated, disposable database
 * (CI sets it; locally see docs/runbooks.md → "Integration tests"). Skipped otherwise.
 */
import 'reflect-metadata';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@avs/database';
import { IDLE_TTL_MS, RACE_GRACE_MS, SessionStore } from './sessions';

const url = process.env.TEST_DATABASE_URL;

describe('SessionStore on Postgres', { skip: url ? false : 'TEST_DATABASE_URL not set' }, () => {
  let db: PrismaClient;
  let userId: string;
  const pepper = randomBytes(16).toString('hex');

  before(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    const u = await db.user.create({ data: { email: `sessions-${randomBytes(6).toString('hex')}@example.test`, passwordHash: 'x' } });
    userId = u.id;
  });

  after(async () => {
    if (!db) return;
    await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
  });

  test('only an HMAC of the refresh token is stored', async () => {
    const store = new SessionStore(db, pepper);
    const { session, refreshToken } = await store.create(userId, 'node-test');
    const row = await db.session.findUniqueOrThrow({ where: { id: session.id } });
    assert.match(row.tokenHash, /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(row).includes(refreshToken.split('.')[1]!), 'the secret never reaches the database');
    assert.equal(row.userAgent, 'node-test');
  });

  test('ten concurrent refreshes with one token: exactly one rotation, the rest are races', async () => {
    const store = new SessionStore(db, pepper);
    const { session, refreshToken } = await store.create(userId);
    const outcomes = await Promise.all(Array.from({ length: 10 }, () => store.refresh(refreshToken)));
    const rotated = outcomes.filter((o) => o.kind === 'rotated');
    assert.equal(rotated.length, 1, `outcomes: ${outcomes.map((o) => o.kind).join(',')}`);
    assert.ok(
      outcomes.every((o) => o.kind === 'rotated' || o.kind === 'race'),
      'losers of the compare-and-swap are benign races, not theft',
    );
    const row = await db.session.findUniqueOrThrow({ where: { id: session.id } });
    assert.equal(row.revokedAt, null);
    const next = await store.refresh((rotated[0] as { refreshToken: string }).refreshToken);
    assert.equal(next.kind, 'rotated', "the winner's token carries the session on");
  });

  test('replaying a rotated token after the grace window revokes the session in the database', async () => {
    let t = Date.now();
    const store = new SessionStore(db, pepper, () => new Date(t));
    const { session, refreshToken } = await store.create(userId);
    const r = await store.refresh(refreshToken);
    assert.equal(r.kind, 'rotated');
    t += RACE_GRACE_MS + 1;
    assert.deepEqual(await store.refresh(refreshToken), { kind: 'rejected', reason: 'reuse' });
    const row = await db.session.findUniqueOrThrow({ where: { id: session.id } });
    assert.equal(row.revokedReason, 'reuse');
    assert.equal(await store.isActive(session.id, userId), false);
    assert.deepEqual(await store.refresh((r as { refreshToken: string }).refreshToken), { kind: 'rejected', reason: 'revoked' });
  });

  test('idle expiry is enforced from stored timestamps (millisecond precision survives the round trip)', async () => {
    let t = Date.now();
    const store = new SessionStore(db, pepper, () => new Date(t));
    const { refreshToken } = await store.create(userId);
    t += IDLE_TTL_MS - 1;
    const r = await store.refresh(refreshToken);
    assert.equal(r.kind, 'rotated', 'one millisecond before idle expiry still refreshes');
    t += IDLE_TTL_MS;
    assert.deepEqual(await store.refresh((r as { refreshToken: string }).refreshToken), { kind: 'rejected', reason: 'expired' });
  });

  test('logout by token revokes; a session id with a guessed secret cannot', async () => {
    const store = new SessionStore(db, pepper);
    const { session, refreshToken } = await store.create(userId);
    assert.equal(await store.revokeByToken(`${session.id}.${'A'.repeat(43)}`, 'logout'), false);
    assert.equal(await store.isActive(session.id, userId), true);
    assert.equal(await store.revokeByToken(refreshToken, 'logout'), true);
    assert.equal(await store.isActive(session.id, userId), false);
    const row = await db.session.findUniqueOrThrow({ where: { id: session.id } });
    assert.equal(row.revokedReason, 'logout');
  });

  test('a new login purges the user’s long-dead sessions only', async () => {
    let t = Date.now();
    const store = new SessionStore(db, pepper, () => new Date(t));
    const old = await store.create(userId);
    await store.revokeByToken(old.refreshToken, 'logout');
    const live = await store.create(userId);
    t += 31 * 86_400_000;
    // `live` passed its absolute expiry too, so both go; a fresh session is created.
    const fresh = await store.create(userId);
    const ids = (await db.session.findMany({ where: { userId }, select: { id: true } })).map((s) => s.id);
    assert.ok(!ids.includes(old.session.id) && !ids.includes(live.session.id));
    assert.ok(ids.includes(fresh.session.id));
  });

  test('deleting the user cascades to their sessions', async () => {
    const other = await db.user.create({ data: { email: `cascade-${randomBytes(6).toString('hex')}@example.test`, passwordHash: 'x' } });
    const store = new SessionStore(db, pepper);
    const { session } = await store.create(other.id);
    await db.user.delete({ where: { id: other.id } });
    assert.equal(await db.session.findUnique({ where: { id: session.id } }), null);
  });
});
