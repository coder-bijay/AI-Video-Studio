/**
 * Channels against a real Postgres: one account per platform per channel, owner scoping,
 * and deleting a channel keeps its accounts. Runs only when TEST_DATABASE_URL is set.
 */
import 'reflect-metadata';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@avs/database';
import { AccountChannelSchema, ChannelSchema } from '@avs/validation';
import type { Db } from '../common/common';
import { ChannelsController } from './channels.controller';

const url = process.env.TEST_DATABASE_URL;

describe('channels on Postgres', { skip: url ? false : 'TEST_DATABASE_URL not set' }, () => {
  let db: PrismaClient;
  let ctrl: ChannelsController;
  const users: { id: string; email: string }[] = [];
  const tag = randomBytes(6).toString('hex');
  const account = (ownerId: string, platform: 'YOUTUBE' | 'INSTAGRAM' | 'TIKTOK', n: string) =>
    db.socialAccount.create({ data: { ownerId, platform, remoteAccountId: `${tag}-${n}`, displayName: n, accessTokenEnc: 'x' } });

  before(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    for (const who of ['a', 'b']) users.push(await db.user.create({ data: { email: `channels-${who}-${tag}@example.test`, passwordHash: 'x' } }));
    ctrl = new ChannelsController({ client: db } as unknown as Db);
  });

  after(async () => {
    if (!db) return;
    await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await db.$disconnect();
  });

  test('a channel holds one account per platform; linking another YouTube replaces the first', async () => {
    const [a] = users;
    const moto = await ctrl.create(a!, ChannelSchema.parse({ name: '  motoupdates ' }));
    assert.equal(moto.name, 'motoupdates');
    const yt1 = await account(a!.id, 'YOUTUBE', 'yt1');
    const yt2 = await account(a!.id, 'YOUTUBE', 'yt2');
    const ig = await account(a!.id, 'INSTAGRAM', 'ig');
    await ctrl.assign(a!, yt1.id, AccountChannelSchema.parse({ channelId: moto.id }));
    await ctrl.assign(a!, ig.id, AccountChannelSchema.parse({ channelId: moto.id }));
    await ctrl.assign(a!, yt2.id, AccountChannelSchema.parse({ channelId: moto.id }));
    const [listed] = await ctrl.list(a!);
    assert.deepEqual(listed!.accounts.map((x) => x.displayName).sort(), ['ig', 'yt2']);
    assert.equal((await db.socialAccount.findUniqueOrThrow({ where: { id: yt1.id } })).channelId, null);

    await assert.rejects(ctrl.create(a!, ChannelSchema.parse({ name: 'motoupdates' })), ConflictException);
    await ctrl.assign(a!, ig.id, AccountChannelSchema.parse({ channelId: null }));
    assert.equal((await db.socialAccount.findUniqueOrThrow({ where: { id: ig.id } })).channelId, null);
  });

  test("another owner's channel or account behaves like a missing one", async () => {
    const [a, b] = users;
    const mine = await ctrl.create(a!, ChannelSchema.parse({ name: 'cooking' }));
    const theirs = await account(b!.id, 'TIKTOK', 'b-tt');
    await assert.rejects(ctrl.assign(b!, theirs.id, AccountChannelSchema.parse({ channelId: mine.id })), NotFoundException);
    await assert.rejects(ctrl.assign(a!, theirs.id, AccountChannelSchema.parse({ channelId: mine.id })), NotFoundException);
    await assert.rejects(ctrl.rename(b!, mine.id, ChannelSchema.parse({ name: 'x' })), NotFoundException);
    await assert.rejects(ctrl.remove(b!, mine.id), NotFoundException);
    assert.deepEqual(await ctrl.list(b!), []);
  });

  test('deleting a channel keeps its accounts connected, just unassigned', async () => {
    const [a] = users;
    const c = await ctrl.create(a!, ChannelSchema.parse({ name: 'travel' }));
    const tt = await account(a!.id, 'TIKTOK', 'tt');
    await ctrl.assign(a!, tt.id, AccountChannelSchema.parse({ channelId: c.id }));
    await ctrl.remove(a!, c.id);
    const row = await db.socialAccount.findUniqueOrThrow({ where: { id: tt.id } });
    assert.equal(row.channelId, null);
    assert.equal(row.status, 'CONNECTED');
  });
});
