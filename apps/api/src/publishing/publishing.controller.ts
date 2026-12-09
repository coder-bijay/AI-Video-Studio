import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Redirect,
} from '@nestjs/common';
import type { z } from 'zod';
import { encryptSecret } from '@avs/config';
import { autoPostMetadata, checkThumbnail, idempotencyKey, pkce, requiredCredits, withCredits } from '@avs/publishing-core';
import type { StructuredScript } from '@avs/shared-types';
import { checkPlatformMetadata, ConnectAccountSchema, PublishAllSchema, PublishSchema, ScheduleSchema } from '@avs/validation';
import { isPublishable } from '@avs/verification-core';
import { config, CurrentUser, Db, JobsService, Public, Storage, ZodPipe, type AuthUser } from '../common/common';
import { audit } from '../common/audit';
import { ownedVideo } from '../common/ownership';
import { assignChannel } from '../channels/channels.controller';
import { ownerAdapters, redirectUri, toPlatform } from './platform-apps';

@Controller()
export class PublishingController {
  constructor(
    private readonly db: Db,
    private readonly jobs: JobsService,
    private readonly storage?: Storage,
  ) {}

  /* ------------------------------ Phase 12 ------------------------------ */

  /** Credits the publish description will carry for this revision's stock images (CC BY / BY-SA). */
  @Get('videos/:id/credits')
  async credits(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query('thumbnailAssetId') thumbnailAssetId?: string) {
    const video = await ownedVideo(this.db.client, u.id, id);
    return { credits: await this.creditsFor(u.id, video.scenes, thumbnailAssetId) };
  }

  /** Scene images in order, then the thumbnail; owner-scoped so a foreign id adds nothing. */
  private async creditsFor(ownerId: string, scenes: { assetId: string | null }[], thumbnailAssetId?: string | null) {
    const ids = [...scenes.map((s) => s.assetId), thumbnailAssetId].filter((x): x is string => !!x);
    if (!ids.length) return [];
    const assets = await this.db.client.asset.findMany({ where: { id: { in: ids }, ownerId }, select: { id: true, generation: true } });
    const byId = new Map(assets.map((a) => [a.id, a]));
    return requiredCredits(ids.map((i) => byId.get(i)).filter((a): a is (typeof assets)[number] => !!a));
  }

  @Post('videos/:id/publish')
  @HttpCode(202)
  publish(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(PublishSchema)) b: z.infer<typeof PublishSchema>) {
    return this.create(u, id, b);
  }

  @Post('videos/:id/schedule')
  @HttpCode(202)
  schedule(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(ScheduleSchema)) b: z.infer<typeof ScheduleSchema>) {
    return this.create(u, id, b, b.scheduledAt);
  }

  private async create(u: AuthUser, videoId: string, b: z.infer<typeof PublishSchema>, scheduledAt?: Date) {
    const video = await ownedVideo(this.db.client, u.id, videoId);
    const latest = video.approvals.find((a) => a.revision === video.revision) ?? null;
    // An extra frame (square, landscape) must exist on this revision and be the file that was approved.
    const format = b.format ? video.formats.find((f) => f.preset === b.format) : null;
    if (b.format && !format) throw new BadRequestException(`This revision has no ${b.format} file`);
    const check = isPublishable(video, latest, format);
    if (!check.ok) throw new ConflictException(check.reason);

    const caps = (await ownerAdapters(this.db.client, u.id))[b.platform].capabilities();
    if (scheduledAt && !caps.supportsScheduling) throw new ConflictException(`${b.platform} does not support scheduling`);
    if (!caps.privacyOptions.includes(b.privacy)) {
      throw new BadRequestException(`${b.platform} cannot post as ${b.privacy}; choose ${caps.privacyOptions.join(' or ')}`);
    }

    // Licence credits for CC BY / BY-SA stock images are added, never left to memory.
    const credits = await this.creditsFor(u.id, video.scenes, b.thumbnailAssetId);
    const description = withCredits(b.description, credits);
    const issues = checkPlatformMetadata(b.platform, { ...b, description });
    if (issues.length) {
      const hint = description !== b.description ? ' (this includes the required image credits; shorten your description)' : '';
      throw new BadRequestException({ message: `Metadata does not meet platform limits${hint}`, issues });
    }
    if (!caps.configured) throw new ConflictException(`${b.platform} is not set up yet: add its app keys on the Social accounts page`);

    const account = await this.db.client.socialAccount.findFirst({ where: { id: b.socialAccountId, ownerId: u.id, platform: b.platform } });
    if (!account) throw new NotFoundException('Social account not found for this platform');
    if (account.status !== 'CONNECTED') throw new ConflictException('Social account needs to be reconnected');

    if (b.thumbnailAssetId) {
      // Owner-scoped: another owner's asset id behaves exactly like a missing one.
      const thumb = await this.db.client.asset.findFirst({ where: { id: b.thumbnailAssetId, ownerId: u.id, confirmed: true } });
      if (!thumb) throw new NotFoundException('Thumbnail image not found');
      const problems = checkThumbnail(caps.thumbnail, thumb);
      if (problems.length) throw new BadRequestException({ message: 'Thumbnail does not meet platform requirements', issues: problems });
    }

    const key = idempotencyKey(video.id, video.revision, b.platform, account.id);
    const existing = await this.db.client.publishJob.findUnique({ where: { idempotencyKey: key } });
    if (existing && existing.status !== 'CANCELLED') return { publishJobId: existing.id, status: existing.status, duplicate: true };

    const data = {
      videoId: video.id,
      revision: video.revision,
      platform: b.platform,
      socialAccountId: account.id,
      idempotencyKey: key,
      title: b.title,
      description,
      hashtags: b.hashtags,
      privacy: b.privacy,
      thumbnailAssetId: b.thumbnailAssetId ?? null,
      thumbnailSetAt: null,
      format: b.format,
      scheduledAt,
      status: scheduledAt ? ('SCHEDULED' as const) : ('PENDING' as const),
      attempts: 0,
      lastError: null,
    };
    const pj = existing ? await this.db.client.publishJob.update({ where: { id: existing.id }, data }) : await this.db.client.publishJob.create({ data });
    await this.db.client.publishLog.create({
      data: { publishJobId: pj.id, event: scheduledAt ? 'scheduled' : 'requested', detail: { by: u.id, confirmed: true } },
    });
    await audit(this.db.client, u.id, 'Video', video.id, 'publish_requested', { platform: b.platform, revision: video.revision });
    // Scheduling is native on supported platforms (uploaded now with a publish time), so no queue delay.
    const delay = 0;
    const job = await this.jobs.start(u.id, 'PUBLISH', 'publish', { type: 'PublishJob', id: pj.id }, { publishJobId: pj.id }, { delay });
    return { publishJobId: pj.id, delayMs: delay, ...job };
  }

  /** The auto thumbnail made with this revision's render (a frame plus the hook text), if any. */
  @Get('videos/:id/thumbnail')
  async thumbnail(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const video = await ownedVideo(this.db.client, u.id, id);
    const asset = await this.autoThumbnail(u.id, video.id, video.revision);
    if (!asset) return { assetId: null, url: null };
    return { assetId: asset.id, url: this.storage ? await this.storage.client.downloadUrl(asset.storageKey, 600) : null };
  }

  private autoThumbnail(ownerId: string, videoId: string, revision: number) {
    return this.db.client.asset.findFirst({
      where: {
        ownerId,
        type: 'IMAGE',
        confirmed: true,
        tags: { has: 'thumbnail' },
        AND: [{ generation: { path: ['videoId'], equals: videoId } }, { generation: { path: ['revision'], equals: revision } }],
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, storageKey: true },
    });
  }

  /**
   * One click after approval: posts the approved revision to every connected account (or one
   * channel's), each with the script's title, caption and platform hashtags, and the auto thumbnail
   * where the platform takes one. Every destination goes through the same checks as a single post
   * (approval of this exact revision, privacy, limits, credits, idempotency) and succeeds or fails
   * on its own. Requires explicit confirmation like any publish.
   */
  @Post('videos/:id/publish-all')
  @HttpCode(202)
  async publishAll(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(PublishAllSchema)) b: z.infer<typeof PublishAllSchema>) {
    const video = await ownedVideo(this.db.client, u.id, id);
    const latest = video.approvals.find((a) => a.revision === video.revision) ?? null;
    const check = isPublishable(video, latest);
    if (!check.ok) throw new ConflictException(`${check.reason} Approve this revision first.`);
    if (b.channelId && !(await this.db.client.channel.findFirst({ where: { id: b.channelId, ownerId: u.id } })))
      throw new NotFoundException('Channel not found');

    const accounts = await this.db.client.socialAccount.findMany({
      where: { ownerId: u.id, status: 'CONNECTED', ...(b.channelId ? { channelId: b.channelId } : {}), id: { notIn: b.skipAccountIds } },
      orderBy: [{ platform: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, platform: true, displayName: true },
    });
    if (!accounts.length) throw new ConflictException('No linked social accounts to post to. Connect one on the Social accounts page.');

    const script = video.scriptVersion.content as unknown as StructuredScript;
    const parent = await this.db.client.script.findUnique({
      where: { id: video.scriptVersion.scriptId },
      select: { contentItem: { select: { topic: true, prompt: true, category: true, project: { select: { category: true, settings: true } } } } },
    });
    const item = parent?.contentItem;
    const settings = (item?.project.settings ?? {}) as Record<string, unknown>;
    const thumb = await this.autoThumbnail(u.id, video.id, video.revision);
    const adapters = await ownerAdapters(this.db.client, u.id);

    const results = [];
    for (const a of accounts) {
      const meta = autoPostMetadata(
        {
          title: script.title ?? '',
          description: script.metadata?.description ?? '',
          caption: script.metadata?.caption,
          topic: item?.topic ?? item?.prompt.slice(0, 80) ?? '',
          category: item?.category ?? item?.project.category ?? null,
          scriptHashtags: script.metadata?.hashtags ?? [],
          projectHashtags: Array.isArray(settings.hashtags) ? settings.hashtags.filter((h): h is string => typeof h === 'string') : [],
        },
        a.platform,
      );
      const takesThumbnail = adapters[a.platform].capabilities().thumbnail.supported && thumb;
      try {
        const r = await this.create(u, id, {
          platform: a.platform,
          socialAccountId: a.id,
          ...meta,
          privacy: b.privacy,
          format: null,
          ...(takesThumbnail ? { thumbnailAssetId: thumb.id } : {}),
          confirm: true,
        });
        results.push({
          accountId: a.id,
          platform: a.platform,
          account: a.displayName,
          ok: true as const,
          publishJobId: r.publishJobId,
          title: meta.title,
          hashtags: meta.hashtags,
        });
      } catch (e) {
        results.push({
          accountId: a.id,
          platform: a.platform,
          account: a.displayName,
          ok: false as const,
          error: e instanceof Error ? e.message : 'Could not post',
        });
      }
    }
    await audit(this.db.client, u.id, 'Video', video.id, 'publish_all_requested', {
      revision: video.revision,
      destinations: results.length,
      ok: results.filter((r) => r.ok).length,
    });
    return { results };
  }

  @Get('publish-jobs')
  list(@CurrentUser() u: AuthUser, @Query('videoId') videoId?: string) {
    return this.db.client.publishJob.findMany({
      where: { socialAccount: { ownerId: u.id }, ...(videoId ? { videoId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        logs: { orderBy: { createdAt: 'desc' }, take: 10 },
        socialAccount: { select: { displayName: true, platform: true } },
        thumbnail: { select: { id: true, mimeType: true } },
      },
    });
  }

  @Post('publish-jobs/:id/retry')
  @HttpCode(202)
  async retry(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const pj = await this.owned(u, id);
    if (pj.status !== 'FAILED') throw new ConflictException('Only failed publish jobs can be retried');
    // The worker reconciles against the platform before re-uploading.
    await this.db.client.publishJob.update({ where: { id }, data: { status: 'PENDING', logs: { create: { event: 'retry_requested' } } } });
    return this.jobs.start(u.id, 'PUBLISH', 'publish', { type: 'PublishJob', id }, { publishJobId: id });
  }

  /** Re-applies a thumbnail that the platform refused after the video itself was uploaded. */
  @Post('publish-jobs/:id/thumbnail/retry')
  @HttpCode(202)
  async retryThumbnail(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const pj = await this.owned(u, id);
    if (!pj.thumbnailAssetId) throw new ConflictException('This publish job has no thumbnail');
    if (pj.thumbnailSetAt) throw new ConflictException('The thumbnail was already applied');
    if (!pj.remoteId || !['PUBLISHED', 'SCHEDULED'].includes(pj.status))
      throw new ConflictException('The video must be uploaded before its thumbnail can be set');
    await this.db.client.publishLog.create({ data: { publishJobId: id, event: 'thumbnail_retry_requested', detail: { by: u.id } } });
    return this.jobs.start(u.id, 'PUBLISH', 'publish', { type: 'PublishJob', id }, { publishJobId: id });
  }

  @Post('publish-jobs/:id/cancel')
  async cancel(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const pj = await this.owned(u, id);
    if (!['PENDING', 'SCHEDULED', 'FAILED'].includes(pj.status)) throw new ConflictException(`Cannot cancel a ${pj.status} job`);
    return this.db.client.publishJob.update({ where: { id }, data: { status: 'CANCELLED', logs: { create: { event: 'cancelled', detail: { by: u.id } } } } });
  }

  private async owned(u: AuthUser, id: string) {
    const pj = await this.db.client.publishJob.findFirst({ where: { id, socialAccount: { ownerId: u.id } } });
    if (!pj) throw new NotFoundException('Publish job not found');
    return pj;
  }

  /* ------------------------------ Phase 11 ------------------------------ */

  @Get('platforms')
  async platforms(@CurrentUser() u: AuthUser) {
    return Object.values(await ownerAdapters(this.db.client, u.id)).map((a) => {
      const { setup: _setup, ...caps } = a.capabilities();
      return caps;
    });
  }

  /** Tokens are never returned to the client. */
  @Get('social-accounts')
  accounts(@CurrentUser() u: AuthUser) {
    return this.db.client.socialAccount.findMany({
      where: { ownerId: u.id },
      select: { id: true, platform: true, displayName: true, status: true, scopes: true, expiresAt: true, createdAt: true, channelId: true },
    });
  }

  @Post('social-accounts/:platform/connect')
  async connect(@CurrentUser() u: AuthUser, @Param('platform') p: string, @Body(new ZodPipe(ConnectAccountSchema)) b: z.infer<typeof ConnectAccountSchema>) {
    const platform = toPlatform(p);
    const adapter = (await ownerAdapters(this.db.client, u.id))[platform];
    const caps = adapter.capabilities();
    if (!caps.configured) throw new ConflictException(`${platform} is not set up yet: add its app keys first`);
    if (caps.setup.httpsOnly && !redirectUri(platform).startsWith('https://')) {
      throw new ConflictException(`${platform} only accepts https sign-in addresses; connect from the hosted site, not ${config.WEB_URL}`);
    }
    if (b.channelId && !(await this.db.client.channel.findFirst({ where: { id: b.channelId, ownerId: u.id } })))
      throw new NotFoundException('Channel not found');
    const { verifier, challenge, state } = pkce();
    await this.db.client.oAuthState.create({
      data: { ownerId: u.id, platform, state, codeVerifier: verifier, channelId: b.channelId ?? null, expiresAt: new Date(Date.now() + 10 * 60_000) },
    });
    return { authorizeUrl: adapter.authorizeUrl(state, challenge, redirectUri(platform)) };
  }

  /** OAuth redirect target. State is single-use, owner-bound and expires after 10 minutes. */
  @Public()
  @Get('social-accounts/:platform/callback')
  @Redirect()
  async callback(@Param('platform') p: string, @Query('state') state?: string, @Query('code') code?: string, @Query('error') error?: string) {
    const platform = toPlatform(p);
    const back = (status: string) => ({ url: `${config.WEB_URL}/integrations?platform=${platform}&status=${status}` });
    if (error || !state || !code) return back('denied');
    const s = await this.db.client.oAuthState.findUnique({ where: { state } });
    if (!s || s.platform !== platform) return back('invalid_state');
    await this.db.client.oAuthState.delete({ where: { state } });
    if (s.expiresAt < new Date()) return back('expired');
    if (!config.ENCRYPTION_KEY) return back('encryption_key_missing');

    try {
      const t = await (await ownerAdapters(this.db.client, s.ownerId))[platform].exchangeCode(code, s.codeVerifier, redirectUri(platform));
      const enc = (v: string) => encryptSecret(v, config.ENCRYPTION_KEY);
      const data = {
        ownerId: s.ownerId,
        platform,
        remoteAccountId: t.remoteAccountId,
        displayName: t.displayName,
        accessTokenEnc: enc(t.accessToken),
        refreshTokenEnc: t.refreshToken ? enc(t.refreshToken) : null,
        expiresAt: t.expiresAt,
        scopes: t.scopes,
        status: 'CONNECTED' as const,
      };
      const account = await this.db.client.socialAccount.upsert({
        where: { platform_remoteAccountId: { platform, remoteAccountId: t.remoteAccountId } },
        update: data,
        create: data,
      });
      // Connected from a channel: the account takes that channel's slot for this platform (if the channel still exists).
      if (s.channelId && (await this.db.client.channel.findFirst({ where: { id: s.channelId, ownerId: s.ownerId } }))) {
        await assignChannel(this.db.client, account.id, platform, s.channelId);
      }
      await audit(this.db.client, s.ownerId, 'SocialAccount', t.remoteAccountId, 'connected', { platform, scopes: t.scopes });
      return back('connected');
    } catch {
      return back('exchange_failed');
    }
  }

  @Delete('social-accounts/:id')
  async disconnect(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const a = await this.db.client.socialAccount.findFirst({ where: { id, ownerId: u.id } });
    if (!a) throw new NotFoundException('Social account not found');
    await audit(this.db.client, u.id, 'SocialAccount', id, 'disconnected');
    return this.db.client.socialAccount.update({
      where: { id },
      data: { status: 'REVOKED', accessTokenEnc: '', refreshTokenEnc: null },
      select: { id: true, status: true },
    });
  }
}
