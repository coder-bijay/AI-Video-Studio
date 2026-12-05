import { Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Put } from '@nestjs/common';
import type { z } from 'zod';
import { Prisma, type PrismaClient } from '@avs/database';
import type { Platform } from '@avs/shared-types';
import { AccountChannelSchema, ChannelSchema } from '@avs/validation';
import { CurrentUser, Db, ZodPipe, type AuthUser } from '../common/common';
import { audit } from '../common/audit';

const ACCOUNT_FIELDS = { id: true, platform: true, displayName: true, status: true } as const;

/**
 * Channels group one account per platform under a brand name ("motoupdates" = its YouTube,
 * Instagram and TikTok), so publishing can target the whole brand at once. Owner-scoped:
 * another owner's channel or account id behaves like a missing one.
 */
@Controller()
export class ChannelsController {
  constructor(private readonly db: Db) {}

  @Get('channels')
  list(@CurrentUser() u: AuthUser) {
    return this.db.client.channel.findMany({
      where: { ownerId: u.id },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, createdAt: true, accounts: { select: ACCOUNT_FIELDS, orderBy: { platform: 'asc' } } },
    });
  }

  @Post('channels')
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(ChannelSchema)) b: z.infer<typeof ChannelSchema>) {
    const c = await this.unique(() => this.db.client.channel.create({ data: { ownerId: u.id, name: b.name }, select: { id: true, name: true } }));
    await audit(this.db.client, u.id, 'Channel', c.id, 'created', { name: c.name });
    return { ...c, accounts: [] };
  }

  @Patch('channels/:id')
  async rename(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(ChannelSchema)) b: z.infer<typeof ChannelSchema>) {
    await this.owned(u, id);
    return this.unique(() => this.db.client.channel.update({ where: { id }, data: { name: b.name }, select: { id: true, name: true } }));
  }

  /** The accounts stay connected; they just no longer belong to a channel. */
  @Delete('channels/:id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.owned(u, id);
    await this.db.client.channel.delete({ where: { id } });
    await audit(this.db.client, u.id, 'Channel', id, 'deleted');
  }

  /** Puts an account in a channel (replacing that channel's account for the same platform) or takes it out. */
  @Put('social-accounts/:id/channel')
  async assign(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(AccountChannelSchema)) b: z.infer<typeof AccountChannelSchema>) {
    const account = await this.db.client.socialAccount.findFirst({ where: { id, ownerId: u.id } });
    if (!account) throw new NotFoundException('Social account not found');
    if (b.channelId) await this.owned(u, b.channelId);
    const updated = await assignChannel(this.db.client, account.id, account.platform, b.channelId);
    await audit(this.db.client, u.id, 'SocialAccount', id, 'channel_changed', { channelId: b.channelId });
    return updated;
  }

  private async owned(u: AuthUser, id: string) {
    const c = await this.db.client.channel.findFirst({ where: { id, ownerId: u.id } });
    if (!c) throw new NotFoundException('Channel not found');
    return c;
  }

  private async unique<T>(op: () => Promise<T>): Promise<T> {
    try {
      return await op();
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('You already have a channel with that name');
      throw e;
    }
  }
}

/**
 * Links an account to a channel, first unlinking whichever account held that platform's slot
 * (a channel has at most one YouTube, one Instagram and one TikTok). Callers check ownership.
 */
export function assignChannel(db: PrismaClient, accountId: string, platform: Platform, channelId: string | null) {
  return db.$transaction(async (tx) => {
    if (channelId) await tx.socialAccount.updateMany({ where: { channelId, platform, NOT: { id: accountId } }, data: { channelId: null } });
    return tx.socialAccount.update({ where: { id: accountId }, data: { channelId }, select: { ...ACCOUNT_FIELDS, channelId: true } });
  });
}
