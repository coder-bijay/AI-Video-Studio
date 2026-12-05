import { BadRequestException, ConflictException, Controller, Get, Param, Query } from '@nestjs/common';
import { Platform, type StructuredScript } from '@avs/shared-types';
import { exportCaption, requiredCredits, suggestHashtags, withCredits, type HashtagSuggestion } from '@avs/publishing-core';
import { isPublishable } from '@avs/verification-core';
import { CurrentUser, Db, Storage, type AuthUser } from '../common/common';
import { ownedVideo } from '../common/ownership';

const PLATFORMS = Object.values(Platform);

/** "Why Cats Purr?" → "why-cats-purr" (ASCII, for a download filename). */
export function fileSlug(text: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '-')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || 'video';
}

/**
 * Phase 12 — the "export" path for people who upload by hand: hashtag suggestions per platform and an
 * export package (MP4 download + ready-to-paste caption). Export follows the publishing rule: only the
 * exact approved revision (same checksum) can be exported.
 */
@Controller()
export class ExportController {
  constructor(
    private readonly db: Db,
    private readonly storage: Storage,
  ) {}

  @Get('videos/:id/hashtags')
  async hashtags(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query('platform') platform?: string) {
    const ctx = await this.context(u.id, id);
    const wanted = platform ? [this.platform(platform)] : PLATFORMS;
    return wanted.map((p) => this.suggest(ctx, p));
  }

  @Get('videos/:id/export')
  async export(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const ctx = await this.context(u.id, id);
    const { video, script } = ctx;
    const latest = video.approvals.find((a) => a.revision === video.revision) ?? null;
    const check = isPublishable(video, latest);
    if (!check.ok) throw new ConflictException(`${check.reason} Approve this revision before exporting it.`);
    if (video.mediaPurgedAt || !video.storageKey) throw new ConflictException("This revision's media is no longer stored. Render a new revision.");

    // Licence credits for CC BY / BY-SA stock images travel with the export too (owner-scoped lookup).
    const ids = video.scenes.map((s) => s.assetId).filter((x): x is string => !!x);
    const assets = ids.length ? await this.db.client.asset.findMany({ where: { id: { in: ids }, ownerId: u.id }, select: { generation: true } }) : [];
    const description = withCredits(script.metadata.description ?? '', requiredCredits(assets));
    const filename = `${fileSlug(script.title || ctx.topic)}-rev${video.revision}.mp4`;

    return {
      videoId: video.id,
      revision: video.revision,
      checksum: video.checksum,
      durationSec: video.durationSec,
      filename,
      url: await this.storage.client.downloadUrl(video.storageKey, 900, { filename }),
      title: script.title,
      description,
      platforms: PLATFORMS.map((p) => {
        const s = this.suggest(ctx, p);
        return { ...s, caption: exportCaption(description, s.hashtags) };
      }),
    };
  }

  private platform(p: string): Platform {
    const up = p.toUpperCase();
    if (!(PLATFORMS as string[]).includes(up)) throw new BadRequestException('Unknown platform');
    return up as Platform;
  }

  private suggest(ctx: Awaited<ReturnType<ExportController['context']>>, platform: Platform): HashtagSuggestion {
    return suggestHashtags({
      platform,
      topic: ctx.topic,
      title: ctx.script.title,
      category: ctx.category,
      scriptHashtags: ctx.script.metadata.hashtags ?? [],
      projectHashtags: ctx.projectHashtags,
    });
  }

  private async context(ownerId: string, videoId: string) {
    const video = await ownedVideo(this.db.client, ownerId, videoId);
    const parent = await this.db.client.script.findUnique({
      where: { id: video.scriptVersion.scriptId },
      select: { contentItem: { select: { topic: true, prompt: true, category: true, project: { select: { category: true, settings: true } } } } },
    });
    const item = parent?.contentItem;
    const settings = (item?.project.settings ?? {}) as Record<string, unknown>;
    const projectHashtags = Array.isArray(settings.hashtags) ? settings.hashtags.filter((h): h is string => typeof h === 'string') : [];
    return {
      video,
      script: video.scriptVersion.content as unknown as StructuredScript,
      topic: item?.topic ?? item?.prompt ?? '',
      category: item?.category ?? item?.project.category ?? null,
      projectHashtags,
    };
  }
}
