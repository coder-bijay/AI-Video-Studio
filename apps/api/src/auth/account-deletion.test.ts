/** Phase 14 — DELETE /users/me: re-auth, typed confirmation, instant sign-out, queued erase. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import type { Response } from 'express';
import type { Db, Queues } from '../common/common';
import { AuthController } from './auth.controller';
import { DeleteAccountSchema, UsersController } from './users.controller';

const USER = { id: 'u1', email: 'a@b.c' };

async function setup() {
  const passwordHash = await bcrypt.hash('correct horse battery', 4);
  const row = { id: 'u1', email: 'a@b.c', name: null, passwordHash, deletionRequestedAt: null as Date | null };
  const sessions = [
    { id: 's1', userId: 'u1', revokedAt: null as Date | null, revokedReason: null as string | null },
    { id: 's2', userId: 'u1', revokedAt: null as Date | null, revokedReason: null as string | null },
  ];
  const enqueued: unknown[] = [];
  const audits: string[] = [];
  const client = {
    user: {
      findUnique: async ({ where }: { where: { id?: string; email?: string } }) => (where.id === 'u1' || where.email === 'a@b.c' ? { ...row } : null),
      update: async ({ data }: { data: { deletionRequestedAt: Date } }) => Object.assign(row, data),
    },
    session: {
      updateMany: async ({ data }: { data: { revokedAt: Date; revokedReason: string } }) => {
        for (const s of sessions) if (!s.revokedAt) Object.assign(s, data);
        return { count: sessions.length };
      },
    },
    auditEvent: { create: async ({ data }: { data: { action: string } }) => void audits.push(data.action) },
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  const db = { client } as unknown as Db;
  const queues = {
    client: { enqueueAccountDeletion: async (p: unknown) => (enqueued.push(p), { id: 'account-deletion-u1' }) },
  } as unknown as Queues;
  const cleared: string[] = [];
  const res = { clearCookie: (n: string) => cleared.push(n), cookie: () => undefined } as unknown as Response;
  return { row, sessions, enqueued, audits, cleared, res, users: new UsersController(db, queues), auth: new AuthController(db) };
}

test('the typed confirmation phrase is required', () => {
  assert.equal(DeleteAccountSchema.safeParse({ password: 'x', confirm: 'delete my account' }).success, false);
  assert.equal(DeleteAccountSchema.safeParse({ password: 'x' }).success, false);
  assert.equal(DeleteAccountSchema.safeParse({ password: 'x', confirm: 'DELETE MY ACCOUNT' }).success, true);
});

test('a wrong password changes nothing', async () => {
  const t = await setup();
  await assert.rejects(t.users.remove(USER, { password: 'nope', confirm: 'DELETE MY ACCOUNT' }, t.res), ForbiddenException);
  assert.equal(t.row.deletionRequestedAt, null);
  assert.ok(t.sessions.every((s) => !s.revokedAt));
  assert.deepEqual(t.enqueued, []);
});

test('deletion marks the account, signs out every session and queues an ids-only job', async () => {
  const t = await setup();
  const r = await t.users.remove(USER, { password: 'correct horse battery', confirm: 'DELETE MY ACCOUNT' }, t.res);
  assert.deepEqual(r, { jobId: 'account-deletion-u1', status: 'queued' });
  assert.ok(t.row.deletionRequestedAt instanceof Date);
  assert.ok(t.sessions.every((s) => s.revokedReason === 'account_deleted'));
  assert.equal(t.enqueued.length, 1);
  const payload = t.enqueued[0] as Record<string, unknown>;
  assert.deepEqual(Object.keys(payload).sort(), ['correlationId', 'schemaVersion', 'userId'], 'no credentials or personal data in the payload');
  assert.equal(payload.userId, 'u1');
  assert.deepEqual(t.cleared.sort(), ['avs_access', 'avs_refresh']);
  assert.deepEqual(t.audits, ['deletion_requested']);
});

test('an account pending deletion cannot sign in, even with the right password', async () => {
  const t = await setup();
  await t.users.remove(USER, { password: 'correct horse battery', confirm: 'DELETE MY ACCOUNT' }, t.res);
  const req = { get: () => undefined } as never;
  await assert.rejects(t.auth.login({ email: 'a@b.c', password: 'correct horse battery' }, req, t.res), UnauthorizedException);
});
