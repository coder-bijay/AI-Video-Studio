/**
 * Phase 1 — session lifecycle: expiry, rotation, refresh races, reuse detection, logout.
 * The in-memory table yields between reads and writes (like a real DB round-trip) and
 * applies updateMany atomically (like Postgres), so concurrent refreshes really interleave.
 */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { PrismaClient, Session } from '@avs/database';
import { AuthGuard, config, type Db } from '../common/common';
import { AuthController } from './auth.controller';
import { ABSOLUTE_TTL_MS, IDLE_TTL_MS, RACE_GRACE_MS, SessionStore } from './sessions';

const tick = () => new Promise((r) => setImmediate(r));

function memoryDb() {
  const rows = new Map<string, Session>();
  let n = 0;
  const matches = (s: Session, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => (v === null ? s[k as keyof Session] === null : s[k as keyof Session] === v));
  const session = {
    async create({ data }: { data: Partial<Session> & { userId: string } }) {
      await tick();
      const id = `c${String(++n).padStart(24, '0')}`;
      const row = { id, previousTokenHash: null, revokedAt: null, revokedReason: null, userAgent: null, createdAt: new Date(), ...data } as Session;
      rows.set(id, row);
      return { ...row };
    },
    async update({ where, data }: { where: { id: string }; data: Partial<Session> }) {
      await tick();
      const row = Object.assign(rows.get(where.id)!, data);
      return { ...row };
    },
    async updateMany({ where, data }: { where: Record<string, unknown>; data: Partial<Session> }) {
      await tick();
      let count = 0;
      for (const s of rows.values()) {
        if (!matches(s, where)) continue;
        Object.assign(s, data);
        count++;
      }
      return { count };
    },
    async findUnique({ where }: { where: { id: string } }) {
      await tick();
      const row = rows.get(where.id);
      return row ? { ...row } : null;
    },
    async deleteMany() {
      return { count: 0 };
    },
  };
  const user = {
    async findUnique({ where }: { where: { id?: string; email?: string } }) {
      return where.id === 'u1' || where.email === 'a@b.c' ? { id: 'u1', email: 'a@b.c', name: null, passwordHash: '' } : null;
    },
  };
  return { client: { session, user } as unknown as PrismaClient, rows };
}

function clock(start = Date.UTC(2026, 11, 4)) {
  let t = start;
  return { now: () => new Date(t), advance: (ms: number) => (t += ms) };
}

test('refresh rotates: the new token works once, the old one is then theft', async () => {
  const { client, rows } = memoryDb();
  const c = clock();
  const store = new SessionStore(client, 'pepper', c.now);
  const { refreshToken: t0, session } = await store.create('u1');

  const r1 = await store.refresh(t0);
  assert.equal(r1.kind, 'rotated');
  const t1 = (r1 as { refreshToken: string }).refreshToken;
  assert.notEqual(t1, t0);
  assert.equal(rows.get(session.id)!.tokenHash.length, 64, 'only a hash is stored');
  assert.ok(![...rows.values()].some((s) => JSON.stringify(s).includes(t1.split('.')[1]!)), 'secret never stored');

  c.advance(RACE_GRACE_MS + 1);
  assert.deepEqual(await store.refresh(t0), { kind: 'rejected', reason: 'reuse' });
  assert.equal(rows.get(session.id)!.revokedReason, 'reuse');
  assert.deepEqual(await store.refresh(t1), { kind: 'rejected', reason: 'revoked' }, 'the thief and the victim are both logged out');
});

test('concurrent refreshes with the same token: one rotates, the others are benign races', async () => {
  const { client, rows } = memoryDb();
  const store = new SessionStore(client, 'pepper', clock().now);
  const { refreshToken, session } = await store.create('u1');

  const outcomes = await Promise.all([store.refresh(refreshToken), store.refresh(refreshToken), store.refresh(refreshToken)]);
  const kinds = outcomes.map((o) => o.kind).sort();
  assert.deepEqual(kinds, ['race', 'race', 'rotated']);
  assert.equal(rows.get(session.id)!.revokedAt, null, 'a race is not treated as theft');

  const winner = outcomes.find((o) => o.kind === 'rotated') as { refreshToken: string };
  assert.equal((await store.refresh(winner.refreshToken)).kind, 'rotated', "the winner's token keeps the session going");
});

test('the race window closes: a late replay of the previous token revokes the session', async () => {
  const { client } = memoryDb();
  const c = clock();
  const store = new SessionStore(client, 'pepper', c.now);
  const { refreshToken } = await store.create('u1');
  await store.refresh(refreshToken);
  c.advance(RACE_GRACE_MS - 1);
  assert.equal((await store.refresh(refreshToken)).kind, 'race');
  c.advance(2);
  assert.deepEqual(await store.refresh(refreshToken), { kind: 'rejected', reason: 'reuse' });
});

test('idle expiry ends a session; refreshing slides it, but never past the absolute limit', async () => {
  const { client } = memoryDb();
  const c = clock();
  const store = new SessionStore(client, 'pepper', c.now);

  const idle = await store.create('u1');
  c.advance(IDLE_TTL_MS);
  assert.deepEqual(await store.refresh(idle.refreshToken), { kind: 'rejected', reason: 'expired' });
  assert.equal(await store.isActive(idle.session.id, 'u1'), false, 'an expired session is revoked');

  let { refreshToken: t } = await store.create('u1');
  let elapsed = 0;
  while (elapsed + IDLE_TTL_MS / 2 < ABSOLUTE_TTL_MS) {
    c.advance(IDLE_TTL_MS / 2);
    elapsed += IDLE_TTL_MS / 2;
    const r = await store.refresh(t);
    assert.equal(r.kind, 'rotated', `still active after ${elapsed / 86_400_000} days of use`);
    t = (r as { refreshToken: string }).refreshToken;
  }
  c.advance(ABSOLUTE_TTL_MS - elapsed);
  assert.deepEqual(await store.refresh(t), { kind: 'rejected', reason: 'expired' });
});

test('malformed, unknown and foreign tokens are rejected', async () => {
  const { client, rows } = memoryDb();
  const store = new SessionStore(client, 'pepper', clock().now);
  const { session } = await store.create('u1');
  assert.deepEqual(await store.refresh(undefined), { kind: 'rejected', reason: 'malformed' });
  assert.deepEqual(await store.refresh('not-a-token'), { kind: 'rejected', reason: 'malformed' });
  assert.deepEqual(await store.refresh(`c${'9'.repeat(24)}.${'A'.repeat(43)}`), { kind: 'rejected', reason: 'unknown' });
  // A guessed secret for a real session id is treated as theft.
  assert.deepEqual(await store.refresh(`${session.id}.${'A'.repeat(43)}`), { kind: 'rejected', reason: 'reuse' });
  assert.ok(rows.get(session.id)!.revokedAt);
});

test('revokeByToken needs the real token, so a session id alone cannot log someone out', async () => {
  const { client } = memoryDb();
  const store = new SessionStore(client, 'pepper', clock().now);
  const { session, refreshToken } = await store.create('u1');
  assert.equal(await store.revokeByToken(`${session.id}.${'B'.repeat(43)}`, 'logout'), false);
  assert.equal(await store.isActive(session.id, 'u1'), true);
  assert.equal(await store.revokeByToken(refreshToken, 'logout'), true);
  assert.equal(await store.isActive(session.id, 'u1'), false);
  assert.equal(await store.isActive(session.id, 'someone-else'), false);
});

/* ---------------------- Controller + guard behaviour ---------------------- */

function fakeRes() {
  const cookies = new Map<string, string>();
  const cleared: string[] = [];
  const res = {
    cookie: (name: string, value: string) => cookies.set(name, value),
    clearCookie: (name: string) => cleared.push(name),
  } as unknown as Response;
  return { res, cookies, cleared };
}
const req = (cookies: Record<string, string | undefined>, method = 'POST', headers: Record<string, string> = { 'x-requested-with': 'avs' }) =>
  ({ cookies, method, get: (h: string) => headers[h.toLowerCase()] }) as unknown as Request;

function guardCtx(r: Request): ExecutionContext {
  return { getHandler: () => null, getClass: () => null, switchToHttp: () => ({ getRequest: () => r }) } as unknown as ExecutionContext;
}

async function loggedIn() {
  const mem = memoryDb();
  const db = { client: mem.client } as unknown as Db;
  const ctrl = new AuthController(db);
  const guard = new AuthGuard({ getAllAndOverride: () => false } as unknown as Reflector, db);
  const store = new SessionStore(mem.client, config.JWT_REFRESH_SECRET);
  const { session, refreshToken } = await store.create('u1');
  const access = jwt.sign({ sub: 'u1', email: 'a@b.c', sid: session.id }, config.JWT_ACCESS_SECRET, { expiresIn: 900 });
  return { ...mem, ctrl, guard, session, refreshToken, access };
}

test('refresh endpoint rotates both cookies; a racing request gets only a new access cookie', async () => {
  const { ctrl, refreshToken } = await loggedIn();
  const a = fakeRes();
  const b = fakeRes();
  await Promise.all([ctrl.refresh(req({ avs_refresh: refreshToken }), a.res), ctrl.refresh(req({ avs_refresh: refreshToken }), b.res)]);
  const sets = [a, b].map((x) => [...x.cookies.keys()].sort().join(','));
  assert.deepEqual(sets.sort(), ['avs_access', 'avs_access,avs_refresh']);
});

test('a rejected refresh clears both cookies and answers 401', async () => {
  const { ctrl } = await loggedIn();
  const r = fakeRes();
  await assert.rejects(ctrl.refresh(req({ avs_refresh: 'garbage' }), r.res), UnauthorizedException);
  assert.deepEqual(r.cleared.sort(), ['avs_access', 'avs_refresh']);
});

test('logout revokes the session: the old access token and refresh token stop working', async () => {
  const { ctrl, guard, access, refreshToken } = await loggedIn();
  assert.equal(await guard.canActivate(guardCtx(req({ avs_access: access }, 'GET'))), true);

  await ctrl.logout(req({ avs_refresh: refreshToken, avs_access: access }), fakeRes().res);
  await assert.rejects(guard.canActivate(guardCtx(req({ avs_access: access }, 'GET'))), UnauthorizedException);
  await assert.rejects(ctrl.refresh(req({ avs_refresh: refreshToken }), fakeRes().res), UnauthorizedException);
});

test('logout with only the access cookie still revokes the session', async () => {
  const { ctrl, guard, access } = await loggedIn();
  await ctrl.logout(req({ avs_access: access }), fakeRes().res);
  await assert.rejects(guard.canActivate(guardCtx(req({ avs_access: access }, 'GET'))), UnauthorizedException);
});

test('guard: expired access tokens, tokens without a session, and missing CSRF header are refused', async () => {
  const { guard, session } = await loggedIn();
  const expired = jwt.sign({ sub: 'u1', email: 'a@b.c', sid: session.id, exp: Math.floor(Date.now() / 1000) - 1 }, config.JWT_ACCESS_SECRET);
  await assert.rejects(guard.canActivate(guardCtx(req({ avs_access: expired }, 'GET'))), UnauthorizedException);
  const legacy = jwt.sign({ sub: 'u1', email: 'a@b.c' }, config.JWT_ACCESS_SECRET, { expiresIn: 900 });
  await assert.rejects(guard.canActivate(guardCtx(req({ avs_access: legacy }, 'GET'))), UnauthorizedException);
  const forged = jwt.sign({ sub: 'u2', email: 'x@y.z', sid: session.id }, config.JWT_ACCESS_SECRET, { expiresIn: 900 });
  await assert.rejects(
    guard.canActivate(guardCtx(req({ avs_access: forged }, 'GET'))),
    UnauthorizedException,
    "a session id cannot be paired with another user's id",
  );
  await assert.rejects(guard.canActivate(guardCtx(req({}, 'POST', {}))), ForbiddenException);
});
