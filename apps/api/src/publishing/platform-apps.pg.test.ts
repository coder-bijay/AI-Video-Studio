/**
 * App keys entered in the UI: stored encrypted, never returned, owner-scoped, and used for
 * connecting. Runs only when TEST_DATABASE_URL is set.
 */
import 'reflect-metadata';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@avs/database';
import { AppCredentialsSchema } from '@avs/validation';
import type { Db } from '../common/common';

const url = process.env.TEST_DATABASE_URL;
process.env.ENCRYPTION_KEY ||= randomBytes(32).toString('base64');

describe('platform app keys on Postgres', { skip: url ? false : 'TEST_DATABASE_URL not set' }, () => {
  let db: PrismaClient;
  let mod: typeof import('./platform-apps');
  let ctrl: InstanceType<(typeof import('./platform-apps'))['PlatformAppsController']>;
  const users: { id: string; email: string }[] = [];
  const tag = randomBytes(6).toString('hex');
  const SECRET = `GOCSPX-${tag}-very-secret`;

  before(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    mod = await import('./platform-apps');
    for (const who of ['a', 'b']) users.push(await db.user.create({ data: { email: `apps-${who}-${tag}@example.test`, passwordHash: 'x' } }));
    ctrl = new mod.PlatformAppsController({ client: db } as unknown as Db);
  });

  after(async () => {
    if (!db) return;
    await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await db.$disconnect();
  });

  test('saved keys are encrypted at rest, never returned, and switch the platform on', async () => {
    const [a] = users;
    await ctrl.save(a!, 'youtube', AppCredentialsSchema.parse({ clientId: ' 123.apps.googleusercontent.com ', clientSecret: SECRET }));
    const row = await db.providerCredential.findUniqueOrThrow({ where: { ownerId_provider: { ownerId: a!.id, provider: 'app:YOUTUBE' } } });
    assert.ok(!row.secretEnc.includes(SECRET), 'secret is not stored in plain text');

    const list = await ctrl.list(a!);
    assert.ok(!JSON.stringify(list).includes(SECRET), 'secret is never returned');
    const yt = list.find((x) => x.platform === 'YOUTUBE')!;
    assert.equal(yt.source, 'saved');
    assert.equal(yt.clientId, '123.apps.googleusercontent.com');
    assert.match(yt.redirectUri, /\/api\/v1\/social-accounts\/youtube\/callback$/);
    assert.equal((await mod.ownerAdapters(db, a!.id)).YOUTUBE.capabilities().configured, true);
  });

  test("another owner's keys are invisible and unused", async () => {
    const [, b] = users;
    const list = await ctrl.list(b!);
    assert.equal(list.find((x) => x.platform === 'YOUTUBE')!.clientId, null);
    assert.deepEqual(await mod.ownerAppCredentials(db, b!.id), {});
    await ctrl.remove(b!, 'youtube'); // removing nothing of theirs is a no-op
    assert.equal(await db.providerCredential.count({ where: { provider: 'app:YOUTUBE', ownerId: users[0]!.id } }), 1);
  });

  test('Instagram and TikTok need an https site address', async () => {
    const [a] = users;
    const list = await ctrl.list(a!);
    const httpSite = !list[0]!.redirectUri.startsWith('https://');
    for (const p of ['INSTAGRAM', 'TIKTOK']) assert.equal(list.find((x) => x.platform === p)!.redirectAllowed, !httpSite);
    assert.equal(list.find((x) => x.platform === 'YOUTUBE')!.redirectAllowed, true);
  });

  test('removing keys turns the platform off again; unknown platforms are refused', async () => {
    const [a] = users;
    await ctrl.remove(a!, 'youtube');
    assert.equal((await ctrl.list(a!)).find((x) => x.platform === 'YOUTUBE')!.source === 'saved', false);
    await assert.rejects(ctrl.save(a!, 'myspace', AppCredentialsSchema.parse({ clientId: 'abcd', clientSecret: 'efgh' })), /Unknown platform/);
    assert.throws(() => AppCredentialsSchema.parse({ clientId: 'has space', clientSecret: 'x' }));
  });
});
