/**
 * Permanent project deletion. The owner types the project's name to confirm.
 *
 * What goes: the project, every video idea in it (research, facts, scripts, renders, approvals,
 * publish records), the project's own media files and their storage objects, and the job history
 * of those items. What stays: posts already live on YouTube/Instagram/TikTok (we never delete
 * them remotely), and any project media that another project's video still uses (it moves to
 * the media library, outside any project).
 *
 * Refused (409) while a render or an upload is still running, so a worker never writes into a
 * project that no longer exists. Files go first, then rows: if storage fails nothing in the
 * database changes and the owner can simply try again (S3 deletes are idempotent).
 */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@avs/database';

export interface KeyDeleter {
  deleteKeys(ownerId: string, keys: string[]): Promise<number>;
}

export interface ProjectDeletionResult {
  deleted: true;
  videos: number;
  files: number;
  keptMedia: number;
}

const BUSY_RENDER = ['QUEUED', 'GENERATING_ASSETS', 'RENDERING', 'VALIDATING'] as const;
const BUSY_PUBLISH = ['PENDING', 'UPLOADING'] as const;

export async function deleteProject(db: PrismaClient, storage: KeyDeleter, ownerId: string, id: string, confirmName: string): Promise<ProjectDeletionResult> {
  const project = await db.project.findFirst({ where: { id, ownerId }, select: { id: true, name: true } });
  if (!project) throw new NotFoundException('Project not found');
  if (confirmName.trim() !== project.name.trim()) throw new BadRequestException('Type the project name exactly to delete it');

  const inProject = { scriptVersion: { script: { contentItem: { projectId: id } } } };
  const [rendering, uploading] = await Promise.all([
    db.video.count({ where: { ...inProject, renderStatus: { in: [...BUSY_RENDER] } } }),
    db.publishJob.count({ where: { video: inProject, status: { in: [...BUSY_PUBLISH] } } }),
  ]);
  if (rendering) throw new ConflictException('A video in this project is still being made. Wait for it to finish, then delete.');
  if (uploading) throw new ConflictException('A video in this project is still being posted. Wait for it to finish, then delete.');

  const [items, videos, assets] = await Promise.all([
    db.contentItem.findMany({
      where: { projectId: id },
      select: {
        id: true,
        researchReports: { select: { id: true, claims: { select: { id: true } } } },
        scripts: { select: { id: true, versions: { select: { id: true } } } },
      },
    }),
    db.video.findMany({ where: inProject, select: { id: true, storageKey: true, publishJobs: { select: { id: true } } } }),
    db.asset.findMany({
      where: { projectId: id, ownerId },
      select: {
        id: true,
        storageKey: true,
        // Still used by a video, or as a thumbnail, in another project? Then it stays.
        _count: {
          select: {
            scenes: { where: { video: { scriptVersion: { script: { contentItem: { projectId: { not: id } } } } } } },
            thumbnailFor: { where: { video: { scriptVersion: { script: { contentItem: { projectId: { not: id } } } } } } },
          },
        },
      },
    }),
  ]);
  // Photos/clips attached to a video idea in another project (by id, no foreign key) stay too.
  const attachedElsewhere = new Set(
    (
      await db.contentItem.findMany({
        where: { project: { ownerId }, projectId: { not: id }, mediaAssetIds: { hasSome: assets.map((a) => a.id) } },
        select: { mediaAssetIds: true },
      })
    ).flatMap((i) => i.mediaAssetIds),
  );
  const isShared = (a: (typeof assets)[number]) => a._count.scenes + a._count.thumbnailFor > 0 || attachedElsewhere.has(a.id);
  const shared = assets.filter(isShared);
  const own = assets.filter((a) => !isShared(a));
  const sharedKeys = new Set(shared.map((a) => a.storageKey));
  const keys = [...own.map((a) => a.storageKey), ...videos.flatMap((v) => (v.storageKey ? [v.storageKey] : []))].filter((k) => !sharedKeys.has(k));

  const files = keys.length ? await storage.deleteKeys(ownerId, keys) : 0;

  const entityIds = [
    ...items.flatMap((i) => [
      i.id,
      ...i.researchReports.flatMap((r) => [r.id, ...r.claims.map((c) => c.id)]),
      ...i.scripts.flatMap((s) => [s.id, ...s.versions.map((v) => v.id)]),
    ]),
    ...videos.flatMap((v) => [v.id, ...v.publishJobs.map((p) => p.id)]),
    ...own.map((a) => a.id),
  ];
  await db.$transaction([
    db.generationJob.deleteMany({ where: { ownerId, entityId: { in: entityIds } } }),
    // Scenes of this project's own videos may point at these assets; the project cascade removes them.
    db.project.delete({ where: { id } }),
    db.asset.deleteMany({ where: { id: { in: own.map((a) => a.id) }, ownerId } }),
    db.auditEvent.create({
      data: { ownerId, entityType: 'Project', entityId: id, action: 'deleted', detail: { videos: videos.length, files, keptMedia: shared.length } },
    }),
  ]);
  return { deleted: true, videos: videos.length, files, keptMedia: shared.length };
}
