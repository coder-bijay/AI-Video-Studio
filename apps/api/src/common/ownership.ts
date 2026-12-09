import { NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@avs/database';

/**
 * Owner-scoped loaders. Every lookup walks up to Project.ownerId so a user can
 * never read or mutate another owner's records, even with a guessed id.
 * Not-found and not-yours are indistinguishable on purpose.
 */
export async function ownedProject(db: PrismaClient, ownerId: string, id: string) {
  const p = await db.project.findFirst({ where: { id, ownerId } });
  if (!p) throw new NotFoundException('Project not found');
  return p;
}

export async function ownedContentItem(db: PrismaClient, ownerId: string, id: string) {
  const c = await db.contentItem.findFirst({ where: { id, project: { ownerId } }, include: { project: true } });
  if (!c) throw new NotFoundException('Content item not found');
  return c;
}

export async function ownedReport(db: PrismaClient, ownerId: string, id: string) {
  const r = await db.researchReport.findFirst({
    where: { id, contentItem: { project: { ownerId } } },
    include: { contentItem: true },
  });
  if (!r) throw new NotFoundException('Research report not found');
  return r;
}

export async function ownedClaim(db: PrismaClient, ownerId: string, id: string) {
  const c = await db.factClaim.findFirst({
    where: { id, report: { contentItem: { project: { ownerId } } } },
    include: { report: true },
  });
  if (!c) throw new NotFoundException('Claim not found');
  return c;
}

export async function ownedScriptVersion(db: PrismaClient, ownerId: string, id: string) {
  const v = await db.scriptVersion.findFirst({
    where: { id, script: { contentItem: { project: { ownerId } } } },
    include: { script: { include: { contentItem: { include: { project: true } } } } },
  });
  if (!v) throw new NotFoundException('Script version not found');
  return v;
}

export async function ownedVideo(db: PrismaClient, ownerId: string, id: string) {
  const v = await db.video.findFirst({
    where: { id, scriptVersion: { script: { contentItem: { project: { ownerId } } } } },
    include: {
      scenes: { orderBy: { order: 'asc' } },
      approvals: { orderBy: { createdAt: 'desc' } },
      scriptVersion: true,
      formats: { orderBy: { preset: 'asc' } },
    },
  });
  if (!v) throw new NotFoundException('Video not found');
  return v;
}
