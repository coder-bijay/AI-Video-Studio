/**
 * Auto mode: turns a script into a video revision ready to render, without the owner placing media.
 *
 *   0. the request decides the look: its topic, picture style and audience (a pasted brief's
 *      "Style:", "Audience:" lines) describe every AI picture; scene picture descriptions are followed;
 *   1. the owner's own photos/clips for this idea go on the scenes they show (matched by the words
 *      of their file names), then on scenes that ask for "my photo/clip", then the first free scenes;
 *   2. when AI images are on (IMAGE_PROVIDER), every other scene gets a picture made for it from
 *      the topic, the scene and the VERIFIED facts it states, checked by the AI before use
 *      (see ai-image.ts); a key without image access turns this off for the rest of the video;
 *      the first few of those pictures (AI_VIDEO_MAX_SCENES) are then animated into short clips
 *      made from the checked picture and checked again (see ai-clip.ts); a failed clip keeps the picture;
 *   3. every scene still without a picture gets a public domain photo (CC0 or Public Domain Mark, from curated
 *      collections, never self-labelled uploads) that best matches the scene's visual description,
 *      falling back to the topic. Nothing is copyrighted, so nothing can be claimed; the source
 *      and licence are still stored with the photo (provenance);
 *   4. a scene with no usable photo keeps the animated template background;
 *   5. background music: the owner's choice (off, a mood, their own track); else the brief's "Music:"
 *      line or the video's mood picks a track the app makes for this video (nothing to claim).
 *
 * Idempotent: a re-delivered job reuses the revision it already created for this script version.
 */
import type { PrismaClient } from '@avs/database';
import {
  DEFAULT_OUTPUT,
  fitNarration,
  musicMoodFor,
  musicWanted,
  projectWatermark,
  type ExtraFormatId,
  type MusicMood,
  type MusicSetting,
  type StructuredScript,
} from '@avs/shared-types';
import { ImageGenUnavailableError, readBrief, StockRateLimitedError, type SceneImageBrief } from '@avs/ai-core';
import { autoTransitions } from '@avs/video-core';
import { placeOwnMedia } from './own-media';

export interface ProduceDeps {
  db: PrismaClient;
  /** A checked AI picture for one scene (null when none passed the check); see ai-image.ts. */
  aiImage?(
    scene: { ownerId: string; projectId: string; contentItemId: string; scriptVersionId: string; sceneOrder: number },
    brief: SceneImageBrief,
  ): Promise<{ assetId: string | null; generated: number }>;
  /** A checked AI clip made from the scene's AI picture (null when none passed); see ai-clip.ts. */
  aiClip?(
    scene: {
      ownerId: string;
      projectId: string;
      contentItemId: string;
      scriptVersionId: string;
      sceneOrder: number;
      pictureAssetId: string;
      durationSec: number;
      motion?: string | null;
    },
    brief: SceneImageBrief,
  ): Promise<{ assetId: string | null; generated: number }>;
  /** Most AI clip attempts per video (clips are expensive; a rejected one counts too). */
  maxClips?: number;
  /** Best public domain photo for a scene (scene text, then topic) not already used; null when none. */
  findStock?(sceneText: string, topic: string, exclude: ReadonlySet<string>): Promise<string | null>;
  /** Imports one public domain work into the project's library (refusing anything else); returns the asset id. */
  importStock?(ownerId: string, projectId: string, externalId: string): Promise<string>;
  warn?(message: string, detail: Record<string, unknown>): void;
}

export class ProduceError extends Error {}

export { stockQueries } from '@avs/ai-core';

export async function prepareVideo(
  p: { ownerId: string; scriptVersionId: string },
  deps: ProduceDeps,
): Promise<{ videoId: string; stockScenes: number; aiScenes: number; aiGenerated: number; aiClips: number; aiClipsGenerated: number; reused: boolean }> {
  const { db } = deps;
  const version = await db.scriptVersion.findFirst({
    where: { id: p.scriptVersionId, script: { contentItem: { project: { ownerId: p.ownerId } } } },
    include: { script: { include: { contentItem: true } } },
  });
  if (!version) throw new ProduceError('Script not found');
  const existing = await db.video.findFirst({ where: { scriptVersionId: version.id }, orderBy: { revision: 'desc' } });
  if (existing) return { videoId: existing.id, stockScenes: 0, aiScenes: 0, aiGenerated: 0, aiClips: 0, aiClipsGenerated: 0, reused: true };

  const item = version.script.contentItem;
  const script = version.content as unknown as StructuredScript;
  const own = item.mediaAssetIds.length
    ? await db.asset.findMany({
        where: { id: { in: item.mediaAssetIds }, ownerId: p.ownerId, confirmed: true, type: { in: ['IMAGE', 'VIDEO'] } },
        select: { id: true, tags: true },
      })
    : [];
  const ownById = new Map(own.map((a) => [a.id, a]));
  const scenes = placeOwnMedia(
    script.scenes.map((s) => ({ ...s, assetId: null as string | null })),
    item.mediaAssetIds.flatMap((id) => ownById.get(id) ?? []),
  );

  // The request's own words about the look: a pasted brief's topic, style and audience win.
  const brief = readBrief(item.prompt);
  const asked = brief.script.settings;
  const topic = item.topic ?? asked.topic ?? (brief.kind === 'idea' ? item.prompt.slice(0, 80) : script.title || brief.script.title);
  let aiScenes = 0;
  let aiGenerated = 0;
  let aiClips = 0;
  let aiClipsGenerated = 0;
  let clipsOn = !!deps.aiClip && (deps.maxClips ?? 0) > 0;
  let clipTries = 0;
  if (deps.aiImage) {
    const project = await db.project.findUnique({ where: { id: item.projectId }, select: { visualStyle: true } });
    // Only facts that passed verification describe the picture; the rest of the claims never do.
    const wanted = [...new Set(scenes.flatMap((s) => s.claimIds))];
    const verified = wanted.length
      ? await db.factClaim.findMany({
          where: { id: { in: wanted }, status: 'VERIFIED', removed: false, report: { contentItemId: item.id } },
          select: { id: true, text: true },
        })
      : [];
    const factText = new Map(verified.map((c) => [c.id, c.text]));
    for (const s of scenes) {
      if (s.assetId) continue;
      const where = { ownerId: p.ownerId, projectId: item.projectId, contentItemId: item.id, scriptVersionId: version.id, sceneOrder: s.order };
      const brief: SceneImageBrief = {
        topic,
        contentType: item.contentType,
        audience: asked.audience ?? item.audience,
        visual: s.visualPrompt ?? '',
        narration: s.narration,
        facts: s.claimIds.flatMap((id) => factText.get(id) ?? []),
        style: asked.style ?? project?.visualStyle,
      };
      try {
        const r = await deps.aiImage(where, brief);
        aiGenerated += r.generated;
        if (!r.assetId) continue;
        s.assetId = r.assetId;
        s.mode = 'AI_IMAGE';
        aiScenes++;
      } catch (e) {
        if (e instanceof ImageGenUnavailableError) {
          // No billing / no access: say so once and use free photos for the rest.
          deps.warn?.('AI images unavailable, using public domain photos', { err: e.message });
          break;
        }
        deps.warn?.('AI image skipped', { scene: s.order, err: (e as Error).message });
        continue;
      }
      // Motion for the first scenes: made from the picture that just passed its check.
      // The cap counts attempts, not successes: a rejected clip was still paid for.
      if (clipsOn && deps.aiClip && clipTries < (deps.maxClips ?? 0)) {
        clipTries++;
        try {
          const c = await deps.aiClip({ ...where, pictureAssetId: s.assetId, durationSec: s.durationSec, motion: s.motionPrompt }, brief);
          aiClipsGenerated += c.generated;
          if (c.assetId) {
            s.assetId = c.assetId;
            s.mode = 'AI_ANIMATION';
            aiClips++;
          }
        } catch (e) {
          if (e instanceof ImageGenUnavailableError) {
            deps.warn?.('AI clips unavailable, keeping still pictures', { err: e.message });
            clipsOn = false;
          } else deps.warn?.('AI clip skipped', { scene: s.order, err: (e as Error).message });
        }
      }
    }
  }

  let stockScenes = 0;
  if (deps.findStock && deps.importStock) {
    const used = new Set<string>();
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
        // The library is busy even after waiting: try the whole step again later (the job's
        // back-off) rather than ship scenes without photos. Nothing was created yet.
        if (e instanceof StockRateLimitedError) throw e;
        // One missing photo never stops the video: that scene keeps the animated background.
        deps.warn?.('stock photo skipped', { scene: s.order, err: (e as Error).message });
      }
    }
  }

  // Timing and transitions are decided here too: every narration gets time to be said in full,
  // the total stays at the video's length, and each scene gets a fade or a cut that fits.
  const targetSec = script.scenes.reduce((sum, x) => sum + x.durationSec, 0);
  const timed = autoTransitions(fitNarration(scenes, targetSec));

  const video = await db.video.create({
    data: {
      scriptVersionId: version.id,
      revision: 1,
      // When the words needed longer than the script planned, the video's length is what they need,
      // so the scene editor does not start out flagging the auto-made video.
      // Same defaults as the "Make the video" card: captions (most people watch muted) and the title strip.
      outputSettings: {
        ...DEFAULT_OUTPUT,
        template: 'clean',
        captions: true,
        titleCard: true,
        extraFormats: item.extraFormats as ExtraFormatId[],
        music: await chooseMusic(db, p.ownerId, item, asked.music, asked.tone),
        // The project's default watermark, if the owner set one (a logo is re-checked at render).
        watermark: projectWatermark((await db.project.findUnique({ where: { id: item.projectId }, select: { settings: true } }))?.settings),
        targetDurationSec: Math.max(
          targetSec,
          timed.reduce((n, x) => n + x.durationSec, 0),
        ),
      },
      scenes: {
        create: timed.map((s) => ({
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
  return { videoId: video.id, stockScenes, aiScenes, aiGenerated, aiClips, aiClipsGenerated, reused: false };
}

/**
 * The video's background music: the owner's choice on New video (off, a mood, their own track),
 * else the brief's "Music:" line ("none" turns it off), else a mood from the tone and the kind of video.
 */
export async function chooseMusic(
  db: PrismaClient,
  ownerId: string,
  item: { music: unknown; contentType: string | null; category: string | null; audience: string | null },
  briefMusic: string | undefined,
  briefTone: string | undefined,
): Promise<MusicSetting | null> {
  const choice = (item.music ?? null) as { off?: boolean; mood?: MusicMood; assetId?: string } | null;
  const fallback = defaultMood(item);
  if (choice?.off) return null;
  if (choice?.assetId) {
    const track = await db.asset.findFirst({ where: { id: choice.assetId, ownerId, confirmed: true, type: 'AUDIO' }, select: { id: true } });
    if (track) return { source: 'upload', assetId: track.id, mood: fallback };
  }
  if (choice?.mood) return { source: 'generated', mood: choice.mood };
  if (briefMusic !== undefined && !musicWanted(briefMusic)) return null;
  return { source: 'generated', mood: musicMoodFor(briefMusic, musicMoodFor(briefTone, fallback)) };
}

/** Stories are gentle, kids' videos cheerful, everything else calm. */
export function defaultMood(item: { contentType: string | null; category: string | null; audience: string | null }): MusicMood {
  if (item.contentType === 'FICTIONAL' || item.category === 'FICTION_STORYTELLING') return 'gentle';
  if (item.category === 'CHILDRENS_EDUCATION' || /kid|child/i.test(item.audience ?? '')) return 'cheerful';
  return 'calm';
}
