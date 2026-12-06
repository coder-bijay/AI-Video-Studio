/**
 * Auto mode — a short AI clip for a scene, made FROM the scene's checked AI picture.
 *
 *   picture → fitted to the clip size → clip generated (Veo / Sora) → must be an MP4 of at least
 *   one second → malware scan when on → a still from its middle gets the same check as a picture
 *   (topic, facts, no text/logos/real people, no protected work, safe) → stored as an
 *   AI-generated VIDEO asset. Anything failing → null: the scene keeps its still picture.
 *
 * Clips are expensive, so there is no retry here; a key without video access throws
 * ImageGenUnavailableError so the caller stops asking. Idempotent per script version + scene.
 */
import { ImageGenUnavailableError, sceneClipPrompt, type ImageJudge, type SceneImageBrief, type VideoGenerator } from '@avs/ai-core';
import type { ScanVerdict } from '@avs/net';
import { sha256, sniffMime } from '@avs/storage';
import type { AiImageScene, AiImageStore } from './ai-image';

export interface AiClipDeps {
  generator: VideoGenerator;
  judge: ImageJudge;
  store: AiImageStore;
  /** The scene's picture, as stored. */
  picture(assetId: string): Promise<{ data: Buffer; mimeType: string }>;
  /** The picture scaled and cropped to exactly width×height, as PNG. */
  fitFrame(picture: Buffer, width: number, height: number): Promise<Buffer>;
  /** Length of the clip and a PNG still from its middle; throws when it is not a playable video. */
  inspect(clip: Buffer): Promise<{ durationSec: number; frame: Buffer }>;
  keyFor(ownerId: string, projectId: string, ext: string): string;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  scan?(body: Uint8Array): Promise<ScanVerdict>;
  warn?(message: string, detail: Record<string, unknown>): void;
}

export interface AiClipResult {
  assetId: string | null;
  generated: number;
  reused: boolean;
}

export async function makeSceneClip(
  scene: AiImageScene & { pictureAssetId: string; durationSec: number; motion?: string | null },
  brief: SceneImageBrief,
  deps: AiClipDeps,
): Promise<AiClipResult> {
  const prior = await deps.store.existing(scene);
  if (prior) return { assetId: prior, generated: 0, reused: true };
  const skip = (message: string, detail: Record<string, unknown> = {}): AiClipResult => {
    deps.warn?.(message, { scene: scene.sceneOrder, ...detail });
    return { assetId: null, generated: 0, reused: false };
  };

  const pic = await deps.picture(scene.pictureAssetId);
  const { width, height } = deps.generator.frameSize;
  const frame = await deps.fitFrame(pic.data, width, height);
  const prompt = sceneClipPrompt(brief, scene.motion);
  let clip: Buffer;
  try {
    clip = await deps.generator.generate({ prompt, image: { data: frame, mimeType: 'image/png' }, seconds: scene.durationSec });
  } catch (e) {
    if (e instanceof ImageGenUnavailableError) throw e;
    return skip('AI clip failed', { err: (e as Error).message });
  }
  const done = (r: AiClipResult): AiClipResult => ({ ...r, generated: 1 });

  if (sniffMime(clip.subarray(0, 16)) !== 'video/mp4') return done(skip('AI clip is not an MP4'));
  let info;
  try {
    info = await deps.inspect(clip);
  } catch (e) {
    return done(skip('AI clip is not playable', { err: (e as Error).message }));
  }
  if (!(info.durationSec >= 1)) return done(skip('AI clip is too short', { durationSec: info.durationSec }));
  if (deps.scan) {
    const verdict = await deps.scan(clip);
    if (!verdict.clean) return done(skip('AI clip flagged by the malware scanner', { signature: verdict.signature }));
  }
  let check;
  try {
    check = await deps.judge.check(info.frame, 'image/png', brief);
  } catch (e) {
    return done(skip('AI clip check failed', { err: (e as Error).message }));
  }
  if (!check.ok) return done(skip('AI clip rejected', { reason: check.reason }));

  const key = deps.keyFor(scene.ownerId, scene.projectId, 'mp4');
  const assetId = await deps.store.createPending({
    type: 'VIDEO',
    ownerId: scene.ownerId,
    projectId: scene.projectId,
    storageKey: key,
    mimeType: 'video/mp4',
    size: clip.length,
    provider: deps.generator.name,
    model: deps.generator.model,
    prompt,
    scanStatus: deps.scan ? 'CLEAN' : 'NOT_SCANNED',
    generation: {
      ai: {
        kind: 'clip',
        contentItemId: scene.contentItemId,
        scriptVersionId: scene.scriptVersionId,
        scene: scene.sceneOrder,
        fromAssetId: scene.pictureAssetId,
        topic: brief.topic,
        facts: brief.facts,
        durationSec: info.durationSec,
        check: check.reason,
      },
    },
  });
  await deps.put(key, clip, 'video/mp4');
  await deps.store.confirm(assetId, sha256(clip));
  return { assetId, generated: 1, reused: false };
}
