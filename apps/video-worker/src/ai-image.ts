/**
 * Auto mode — one AI picture for one scene, saved to the project's library.
 *
 *   prompt from the scene (topic, visual, narration, its verified facts) → generate
 *   → magic-byte check (JPEG/PNG/WebP) → malware scan when on → the text model looks at it:
 *   shows the topic, agrees with the facts, no text/logos/real people, safe
 *   → rejected: one more try told why → still rejected: null (the scene falls back to a
 *   public domain photo or the animated background).
 *
 * Idempotent per script version + scene: a re-delivered job reuses the picture it already made.
 */
import { ImageGenUnavailableError, sceneImagePrompt, type ImageGenerator, type ImageJudge, type SceneImageBrief } from '@avs/ai-core';
import type { Prisma, PrismaClient } from '@avs/database';
import type { ScanVerdict } from '@avs/net';
import { sha256, sniffMime } from '@avs/storage';

const IMAGE_MIME: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const AI_IMAGE_ATTEMPTS = 2;
export const AI_IMAGE_LICENSE = 'AI-generated';

export interface AiImageScene {
  ownerId: string;
  projectId: string;
  contentItemId: string;
  scriptVersionId: string;
  sceneOrder: number;
}

export interface AiImageRow {
  type?: 'IMAGE' | 'VIDEO';
  ownerId: string;
  projectId: string;
  storageKey: string;
  mimeType: string;
  size: number;
  provider: string;
  model: string;
  prompt: string;
  scanStatus: 'NOT_SCANNED' | 'CLEAN';
  generation: Record<string, unknown>;
}

export interface AiImageStore {
  existing(s: AiImageScene): Promise<string | null>;
  createPending(row: AiImageRow): Promise<string>;
  confirm(assetId: string, checksum: string): Promise<void>;
}

export interface AiImageDeps {
  generator: ImageGenerator;
  judge: ImageJudge;
  store: AiImageStore;
  keyFor(ownerId: string, projectId: string, ext: string): string;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  scan?(body: Uint8Array): Promise<ScanVerdict>;
  warn?(message: string, detail: Record<string, unknown>): void;
}

export interface AiImageResult {
  assetId: string | null;
  /** Pictures generated (each one costs), including rejected ones. */
  generated: number;
  reused: boolean;
}

/**
 * Makes (or reuses) the scene's picture. Throws ImageGenUnavailableError when the key cannot make
 * images at all, so the caller stops asking for the rest of the video; any other failure → null.
 */
export async function makeSceneImage(scene: AiImageScene, brief: SceneImageBrief, deps: AiImageDeps): Promise<AiImageResult> {
  const prior = await deps.store.existing(scene);
  if (prior) return { assetId: prior, generated: 0, reused: true };

  let note: string | undefined;
  let generated = 0;
  for (let attempt = 1; attempt <= AI_IMAGE_ATTEMPTS; attempt++) {
    const prompt = sceneImagePrompt(brief, note);
    let body: Buffer;
    try {
      body = await deps.generator.generate(prompt, 'portrait');
      generated++;
    } catch (e) {
      if (e instanceof ImageGenUnavailableError) throw e;
      deps.warn?.('AI image failed', { scene: scene.sceneOrder, attempt, err: (e as Error).message });
      continue;
    }
    const mime = sniffMime(body.subarray(0, 16));
    const ext = mime ? IMAGE_MIME[mime] : undefined;
    if (!mime || !ext) {
      note = 'the file was not a picture';
      continue;
    }
    if (deps.scan) {
      const verdict = await deps.scan(body);
      if (!verdict.clean) {
        deps.warn?.('AI image flagged by the malware scanner', { scene: scene.sceneOrder, signature: verdict.signature });
        return { assetId: null, generated, reused: false };
      }
    }
    let check;
    try {
      check = await deps.judge.check(body, mime, brief);
    } catch (e) {
      // Not checked means not used: a picture is only trusted after it has been looked at.
      deps.warn?.('AI image check failed', { scene: scene.sceneOrder, attempt, err: (e as Error).message });
      return { assetId: null, generated, reused: false };
    }
    if (!check.ok) {
      deps.warn?.('AI image rejected', { scene: scene.sceneOrder, attempt, reason: check.reason });
      note = check.reason;
      continue;
    }

    const key = deps.keyFor(scene.ownerId, scene.projectId, ext);
    const assetId = await deps.store.createPending({
      ownerId: scene.ownerId,
      projectId: scene.projectId,
      storageKey: key,
      mimeType: mime,
      size: body.length,
      provider: deps.generator.name,
      model: deps.generator.model,
      prompt,
      scanStatus: deps.scan ? 'CLEAN' : 'NOT_SCANNED',
      generation: {
        ai: {
          contentItemId: scene.contentItemId,
          scriptVersionId: scene.scriptVersionId,
          scene: scene.sceneOrder,
          topic: brief.topic,
          facts: brief.facts,
          attempt,
          check: check.reason,
        },
      },
    });
    await deps.put(key, body, mime);
    await deps.store.confirm(assetId, sha256(body));
    return { assetId, generated, reused: false };
  }
  return { assetId: null, generated, reused: false };
}

/** AI pictures (IMAGE) or the clips made from them (VIDEO), one per script version + scene. */
export function prismaAiImageStore(db: PrismaClient, type: 'IMAGE' | 'VIDEO' = 'IMAGE'): AiImageStore {
  return {
    async existing(s) {
      const a = await db.asset.findFirst({
        where: {
          ownerId: s.ownerId,
          type,
          confirmed: true,
          license: AI_IMAGE_LICENSE,
          AND: [
            { generation: { path: ['ai', 'scriptVersionId'], equals: s.scriptVersionId } },
            { generation: { path: ['ai', 'scene'], equals: s.sceneOrder } },
          ],
        },
        select: { id: true },
      });
      return a?.id ?? null;
    },
    async createPending(row) {
      const a = await db.asset.create({
        data: {
          ...row,
          type,
          checksum: '',
          confirmed: false,
          license: AI_IMAGE_LICENSE,
          tags: ['ai-generated'],
          generation: row.generation as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      return a.id;
    },
    async confirm(assetId, checksum) {
      await db.asset.update({ where: { id: assetId }, data: { confirmed: true, checksum } });
    },
  };
}
