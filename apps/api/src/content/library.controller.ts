import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { DeleteVideoSchema, LibraryQuery, RecreateContentItemSchema as Recreate } from '@avs/validation';
import { CurrentUser, Db, JobsService, Storage, ZodPipe, type AuthUser } from '../common/common';
import { deleteContentItem } from './item-deletion';
import { ownedContentItem, ownedProject } from '../common/ownership';
import { page } from '../common/pagination';

interface LatestVideoRow {
  id: string;
  revision: number;
  renderStatus: string;
  durationSec: number | null;
  checksum: string | null;
  approvals: { revision: number; checksum: string; decision: string }[];
  publishJobs: { platform: string; status: string; remoteUrl: string | null }[];
}

/** One library row: where the video is in the flow, from the newest script version and its newest render. */
export function summarize(row: {
  id: string;
  prompt: string;
  topic: string | null;
  contentType: string | null;
  status: string;
  targetDurationSec: number | null;
  createdAt: Date;
  updatedAt: Date;
  project: { id: string; name: string };
  scripts: { versions: { content: unknown; videos: LatestVideoRow[] }[] }[];
}) {
  const version = row.scripts
    .flatMap((s) => s.versions)
    .slice(0, 1)
    .at(0);
  const v = version?.videos[0];
  const title = (version?.content as { title?: unknown } | undefined)?.title;
  return {
    id: row.id,
    prompt: row.prompt,
    topic: row.topic,
    title: typeof title === 'string' ? title : null,
    contentType: row.contentType,
    status: row.status,
    targetDurationSec: row.targetDurationSec,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    project: row.project,
    latestVideo: v
      ? {
          id: v.id,
          revision: v.revision,
          renderStatus: v.renderStatus,
          durationSec: v.durationSec,
          approved: !!v.checksum && v.approvals.some((a) => a.revision === v.revision && a.checksum === v.checksum && a.decision === 'APPROVED'),
          published: v.publishJobs.filter((j) => j.status === 'PUBLISHED').map((j) => ({ platform: j.platform, url: j.remoteUrl })),
        }
      : null,
  };
}

/**
 * Phase 2 — the video library (every idea across projects, newest activity first, searchable) and
 * "re-create": start a new idea from an old one. A re-created idea starts the whole flow again:
 * nothing verified, scripted or approved carries over.
 */
@Controller()
export class LibraryController {
  constructor(
    private readonly db: Db,
    private readonly jobs: JobsService,
    private readonly storage: Storage,
  ) {}

  /** Deletes one video for good (see item-deletion.ts for what goes and what stays). */
  @Delete('content-items/:id/permanent')
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(DeleteVideoSchema)) _b: z.infer<typeof DeleteVideoSchema>) {
    return deleteContentItem(this.db.client, this.storage.client, u.id, id);
  }

  @Get('library')
  async list(@CurrentUser() u: AuthUser, @Query(new ZodPipe(LibraryQuery)) q: z.infer<typeof LibraryQuery>) {
    const rows = await this.db.client.contentItem.findMany({
      where: {
        project: { ownerId: u.id },
        ...(q.projectId ? { projectId: q.projectId } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.q
          ? {
              OR: [
                { prompt: { contains: q.q, mode: 'insensitive' as const } },
                { topic: { contains: q.q, mode: 'insensitive' as const } },
                { project: { name: { contains: q.q, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: q.take + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      select: {
        id: true,
        prompt: true,
        topic: true,
        contentType: true,
        status: true,
        targetDurationSec: true,
        createdAt: true,
        updatedAt: true,
        project: { select: { id: true, name: true } },
        scripts: {
          select: {
            versions: {
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: {
                content: true,
                videos: {
                  orderBy: { revision: 'desc' },
                  take: 1,
                  select: {
                    id: true,
                    revision: true,
                    renderStatus: true,
                    durationSec: true,
                    checksum: true,
                    approvals: { select: { revision: true, checksum: true, decision: true } },
                    publishJobs: { select: { platform: true, status: true, remoteUrl: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    const p = page(rows, q.take);
    return { items: p.items.map(summarize), nextCursor: p.nextCursor };
  }

  @Post('content-items/:id/recreate')
  @HttpCode(202)
  async recreate(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(Recreate)) b: z.infer<typeof Recreate>) {
    const src = await ownedContentItem(this.db.client, u.id, id);
    const projectId = b.projectId ?? src.projectId;
    if (projectId !== src.projectId) await ownedProject(this.db.client, u.id, projectId);
    const prompt = b.prompt ?? src.prompt;
    // Media is re-checked: deleted or no-longer-usable files simply drop out.
    const wanted = b.mediaAssetIds ?? src.mediaAssetIds;
    const ok = wanted.length
      ? new Set(
          (
            await this.db.client.asset.findMany({
              where: { id: { in: wanted }, ownerId: u.id, confirmed: true, type: { in: ['IMAGE', 'VIDEO'] } },
              select: { id: true },
            })
          ).map((a) => a.id),
        )
      : new Set<string>();
    if (b.mediaAssetIds && b.mediaAssetIds.some((m) => !ok.has(m))) throw new NotFoundException('Photo or video not found');
    const mediaAssetIds = [...new Set(wanted.filter((m) => ok.has(m)))];
    const targetDurationSec = b.targetDurationSec === undefined ? src.targetDurationSec : b.targetDurationSec;

    const item = await this.db.client.contentItem.create({
      data: {
        projectId,
        prompt,
        languages: b.languages ?? src.languages,
        targetDurationSec,
        mediaAssetIds,
        ...(src.voiceSettings ? { voiceSettings: src.voiceSettings as object } : {}),
        conversations: {
          create: {
            projectId,
            title: prompt.slice(0, 80),
            messages: {
              create: { role: 'USER', content: prompt, attachments: { assetIds: mediaAssetIds, targetDurationSec, recreatedFrom: src.id } },
            },
          },
        },
      },
    });
    const job = await this.jobs.start(u.id, 'CLASSIFY', 'classify', { type: 'ContentItem', id: item.id }, {});
    return { item, ...job };
  }
}
