/**
 * Auto mode: turns a script into a video revision ready to render, without the owner placing media.
 *
 *   1. the owner's own photos/clips for this idea go on the first scenes, in order (as in manual mode);
 *   2. every other scene gets a public domain photo (CC0 or Public Domain Mark, from curated
 *      collections, never self-labelled uploads) that best matches the scene's visual description,
 *      falling back to the topic. Nothing is copyrighted, so nothing can be claimed; the source
 *      and licence are still stored with the photo (provenance);
 *   3. a scene with no usable photo keeps the animated template background.
 *
 * Idempotent: a re-delivered job reuses the revision it already created for this script version.
 */
import type { PrismaClient } from '@avs/database';
import { DEFAULT_OUTPUT, type StructuredScript } from '@avs/shared-types';
import { placeMedia } from '@avs/video-core';

export interface ProduceDeps {
  db: PrismaClient;
  /** Best public domain photo for a scene (scene text, then topic) not already used; null when none. */
  findStock?(sceneText: string, topic: string, exclude: ReadonlySet<string>): Promise<string | null>;
  /** Imports one public domain work into the project's library (refusing anything else); returns the asset id. */
  importStock?(ownerId: string, projectId: string, externalId: string): Promise<string>;
  warn?(message: string, detail: Record<string, unknown>): void;
}

export class ProduceError extends Error {}

export { stockQueries } from '@avs/ai-core';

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
        const externalId = await deps.findStock(s.visualPrompt ?? '', topic, used);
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
