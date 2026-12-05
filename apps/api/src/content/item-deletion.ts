/**
 * Permanent deletion of one video (a content item) and everything made for it: research, facts,
 * scripts, every rendered revision with its MP4, captions, narration audio and thumbnail,
 * approvals and posting records, and the job history. What stays: photos and clips in the media
 * library (uploads and imported stock, which other videos may use) and posts already live on
 * YouTube, Instagram or TikTok (never deleted remotely).
 *
 * Refused (409) while a render or an upload is running. Files go first, then rows, so a storage
 * failure changes nothing and the owner can try again.
 */
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@avs/database';
import type { KeyDeleter } from '../projects/project-deletion';

const BUSY_RENDER = ['QUEUED', 'GENERATING_ASSETS', 'RENDERING', 'VALIDATING'] as const;
const BUSY_PUBLISH = ['PENDING', 'UPLOADING'] as const;

export interface ItemDeletionResult {
  deleted: true;
  revisions: number;
  files: number;
}

export async function deleteContentItem(db: PrismaClient, storage: KeyDeleter, ownerId: string, id: string): Promise<ItemDeletionResult> {
  const item = await db.contentItem.findFirst({
    where: { id, project: { ownerId } },
    select: {
      id: true,
      projectId: true,
      researchReports: { select: { id: true, claims: { select: { id: true } } } },
      scripts: { select: { id: true, versions: { select: { id: true } } } },
    },
  });
  if (!item) throw new NotFoundException('Video not found');

  const mine = { scriptVersion: { script: { contentItemId: id } } };
  const [rendering, uploading] = await Promise.all([
    db.video.count({ where: { ...mine, renderStatus: { in: [...BUSY_RENDER] } } }),
    db.publishJob.count({ where: { video: mine, status: { in: [...BUSY_PUBLISH] } } }),
  ]);
  if (rendering) throw new ConflictException('This video is still being made. Wait for it to finish, then delete it.');
  if (uploading) throw new ConflictException('This video is still being posted. Wait for it to finish, then delete it.');

  const videos = await db.video.findMany({ where: mine, select: { id: true, storageKey: true, publishJobs: { select: { id: true } } } });
  const videoIds = videos.map((v) => v.id);
  // Files the renders made (MP4, captions, narration, thumbnail), unless another video uses them.
  const made = videoIds.length
    ? await db.asset.findMany({
        where: { ownerId, OR: videoIds.map((v) => ({ generation: { path: ['videoId'], equals: v } })) },
        select: {
          id: true,
          storageKey: true,
          _count: { select: { scenes: { where: { videoId: { notIn: videoIds } } }, thumbnailFor: { where: { videoId: { notIn: videoIds } } } } },
        },
      })
    : [];
  const own = made.filter((a) => a._count.scenes + a._count.thumbnailFor === 0);
  const keys = [...new Set([...own.map((a) => a.storageKey), ...videos.flatMap((v) => (v.storageKey ? [v.storageKey] : []))])];
  const files = keys.length ? await storage.deleteKeys(ownerId, keys) : 0;

  const entityIds = [
    id,
    ...item.researchReports.flatMap((r) => [r.id, ...r.claims.map((c) => c.id)]),
    ...item.scripts.flatMap((s) => [s.id, ...s.versions.map((v) => v.id)]),
    ...videos.flatMap((v) => [v.id, ...v.publishJobs.map((p) => p.id)]),
    ...own.map((a) => a.id),
  ];
  await db.$transaction([
    db.generationJob.deleteMany({ where: { ownerId, entityId: { in: entityIds } } }),
    db.contentItem.delete({ where: { id } }),
    db.asset.deleteMany({ where: { id: { in: own.map((a) => a.id) }, ownerId } }),
    db.auditEvent.create({ data: { ownerId, entityType: 'ContentItem', entityId: id, action: 'deleted', detail: { revisions: videos.length, files } } }),
  ]);
  return { deleted: true, revisions: videos.length, files };
}
