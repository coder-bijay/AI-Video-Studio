/**
 * Auto mode: turns a script into a video revision ready to render, without the owner placing media.
 *
 *   1. the owner's own photos/clips for this idea go on the first scenes, in order (as in manual mode);
 *   2. every other scene gets a free, openly licensed stock photo (Openverse: CC0 / CC BY / CC BY-SA
 *      with commercial use allowed) found from the scene's visual description, falling back to the
 *      topic. Licence and creator are stored, and credits are added to the post description;
 *   3. a scene with no usable photo keeps the animated template background.
 *
 * Idempotent: a re-delivered job reuses the revision it already created for this script version.
 */
import type { PrismaClient } from '@avs/database';
import { DEFAULT_OUTPUT, type StructuredScript } from '@avs/shared-types';
import { placeMedia } from '@avs/video-core';

export interface ProduceDeps {
  db: PrismaClient;
  /** Best stock photo for a query that is not already used; null when none (or stock is off). */
  findStock?(query: string, exclude: ReadonlySet<string>): Promise<string | null>;
  /** Imports one stock work into the project's library; returns the asset id. */
  importStock?(ownerId: string, projectId: string, externalId: string): Promise<string>;
  warn?(message: string, detail: Record<string, unknown>): void;
}

export class ProduceError extends Error {}

const FILLER = new Set(
  'a an the and or of in on at by to for with from into onto over under near across around through its it this that these those is are was were be being very some each who which while as up down out off cute little small big tiny gentle gently softly peacefully calm cozy beautiful bright glowing soft warm close closeup shot view scene showing image photo picture illustration style cinematic realistic animated cartoon edge surrounded sitting standing swimming resting walking running looking playing holding lying flying'.split(' '),
);

/**
 * Photo libraries match keywords, not sentences ("a cute turtle sitting by a pond at night" finds
 * nothing; "turtle pond night" finds hundreds). Gives the main words, then fewer, most specific first.
 */
export function stockQueries(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !FILLER.has(w));
  const unique = [...new Set(words)];
  const out = [unique.slice(0, 4), unique.slice(0, 2), unique.slice(0, 1)].map((w) => w.join(' ')).filter(Boolean);
  return [...new Set(out)];
}

export async function prepareVideo(p: { ownerId: string; scriptVersionId: string }, deps: ProduceDeps): Promise<{ videoId: string; stockScenes: number; reused: boolean }> {
  const { db } = deps;
  const version = await db.scriptVersion.findFirst({
    where: { id: p.scriptVersionId, script: { contentItem: { project: { ownerId: p.ownerId } } } },
    include: { script: { include: { contentItem: true } } },
  });
  if (!version) throw new ProduceError('Script not found');
  const existing = await db.video.findFirst({ where: { scriptVersionId: version.id }, orderBy: { revision: 'desc' } });
  if (existing) return { videoId: existing.id, stockScenes: 0, reused: true };

  const item = version.script.contentItem;
  const script = version.content as unknown as StructuredScript;
  const own = item.mediaAssetIds.length
    ? await db.asset.findMany({ where: { id: { in: item.mediaAssetIds }, ownerId: p.ownerId, confirmed: true, type: { in: ['IMAGE', 'VIDEO'] } }, select: { id: true } })
    : [];
  const ownIds = new Set(own.map((a) => a.id));
  const scenes = placeMedia(
    script.scenes.map((s) => ({ ...s, assetId: null as string | null })),
    item.mediaAssetIds.filter((id) => ownIds.has(id)),
  );

  let stockScenes = 0;
  if (deps.findStock && deps.importStock) {
    const used = new Set<string>();
    const topic = item.topic ?? item.prompt.slice(0, 80);
    for (const s of scenes) {
      if (s.assetId) continue;
      try {
        let externalId: string | null = null;
        for (const q of [...stockQueries(s.visualPrompt ?? ''), ...stockQueries(topic)]) {
          externalId = await deps.findStock(q, used);
          if (externalId) break;
        }
        if (!externalId) continue;
        used.add(externalId);
        s.assetId = await deps.importStock(p.ownerId, item.projectId, externalId);
        s.mode = 'USER_ASSET';
        stockScenes++;
      } catch (e) {
        // One missing photo never stops the video: that scene keeps the animated background.
        deps.warn?.('stock photo skipped', { scene: s.order, err: (e as Error).message });
      }
    }
  }

  const video = await db.video.create({
    data: {
      scriptVersionId: version.id,
      revision: 1,
      outputSettings: { ...DEFAULT_OUTPUT, targetDurationSec: script.scenes.reduce((sum, x) => sum + x.durationSec, 0) },
      scenes: {
        create: scenes.map((s) => ({
          order: s.order,
          durationSec: s.durationSec,
          narration: s.narration,
          onScreenText: s.onScreenText,
          visualPrompt: s.visualPrompt,
          motionPrompt: s.motionPrompt,
          transition: s.transition,
          mode: s.mode,
          claimIds: s.claimIds,
          assetId: s.assetId,
        })),
      },
    },
  });
  await db.contentItem.update({ where: { id: item.id }, data: { status: 'PRODUCING' } });
  return { videoId: video.id, stockScenes, reused: false };
}
