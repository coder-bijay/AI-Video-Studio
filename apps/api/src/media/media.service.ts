import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { contentPackageMarkdown, type PackageSource, parseScriptContent } from '@uvs/ai-core';
import type { PrismaClient } from '@uvs/database';
import {
  type AddKidsVoice,
  type GenerateMedia,
  type MediaJobPayload,
  VIDEO_JOBS,
} from '@uvs/validation';
import {
  buildCues,
  createMediaAdapters,
  type LibraryVoice,
  MediaProviderError,
  toSrt,
  type Voice,
  type VoiceAdapter,
} from '@uvs/video-core';
import { type AssetView, AssetsService } from '../assets/assets.service.js';
import { API_CONFIG, type ApiConfig } from '../config/app-config.js';
import { fileStem } from '../common/download.js';
import { AppError, conflict } from '../common/errors.js';
import { assertFound } from '../common/owner-scope.js';
import { QueueService } from '../infra/queue.service.js';
import { PRISMA } from '../infra/tokens.js';
import { toJobView } from '../jobs/jobs.service.js';
import { VerificationGateService } from '../verification/verification-gate.service.js';

export const MEDIA_ENTITY = 'script_version_media';

/**
 * The voice an automatic run narrates with: one that speaks the language, a kids' voice for a
 * kids' video and a regular one otherwise, when the account has both.
 */
export function pickVoice(voices: Voice[], language: string, kidsVideo: boolean) {
  const speaks = voices.filter((v) => v.languages.includes(language));
  const pool = speaks.length ? speaks : voices;
  return pool.find((v) => !!v.kids === kidsVideo) ?? pool[0];
}
const ACTIVE = ['QUEUED', 'RUNNING'] as const;
const VOICE_CACHE_MS = 10 * 60 * 1000;
type Role = 'VOICE' | 'VISUAL' | 'SUBTITLES';
/** Which asset kinds can fill each role. */
const ROLE_KINDS: Record<Role, string[]> = {
  VOICE: ['AUDIO'],
  VISUAL: ['IMAGE', 'VIDEO'],
  SUBTITLES: ['SUBTITLE'],
};

const unprocessable = (code: string, message: string, details?: unknown) =>
  new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message, details);

@Injectable()
export class MediaService {
  private readonly voice: VoiceAdapter;
  private voiceCache: { at: number; voices: Voice[] } | null = null;
  /** Kids' library voices per language: the library changes slowly and searching it is slow. */
  private readonly kidsCache = new Map<string, { at: number; voices: LibraryVoice[] }>();

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_CONFIG) config: ApiConfig,
    private readonly assets: AssetsService,
    private readonly gate: VerificationGateService,
    private readonly queues: QueueService,
  ) {
    // Only the voice adapter is used here (to list voices); the key never leaves the server.
    this.voice = createMediaAdapters(config).voice;
  }

  /**
   * The account's voices, kids' voices first. During a provider outage the last list is served
   * (marked `stale`); without one the error says the provider is unreachable, not that a key is
   * missing.
   */
  async voices(): Promise<{
    provider: string;
    voices: Voice[];
    stale: boolean;
    kidsLibrary: boolean;
  }> {
    let stale = false;
    if (!this.voiceCache || Date.now() - this.voiceCache.at > VOICE_CACHE_MS) {
      try {
        const listed = await this.voice.listVoices();
        // Kids' voices first, keeping the provider's order otherwise.
        this.voiceCache = {
          at: Date.now(),
          voices: [...listed.filter((v) => v.kids), ...listed.filter((v) => !v.kids)],
        };
      } catch (err) {
        if (!this.voiceCache)
          throw new AppError(
            HttpStatus.BAD_GATEWAY,
            'VOICE_PROVIDER_UNAVAILABLE',
            err instanceof MediaProviderError && /rejected/.test(err.message)
              ? err.message
              : 'Could not reach the voice provider just now. Try again in a moment.',
          );
        stale = true;
      }
    }
    return {
      provider: this.voice.provider,
      voices: this.voiceCache.voices,
      stale,
      kidsLibrary: !!this.voice.findKidsVoices,
    };
  }

  /**
   * Kids' voices from the provider's library for a language, minus those already in the account.
   * A language with none gets the English ones, which multilingual models speak in that language.
   */
  async kidsVoices(language: string): Promise<{
    available: boolean;
    language: string;
    voices: LibraryVoice[];
  }> {
    if (!this.voice.findKidsVoices) return { available: false, language, voices: [] };
    const found = await this.kidsListFor(language);
    const mine = new Set((this.voiceCache?.voices ?? []).map((v) => v.id));
    return {
      available: true,
      language: found.language,
      voices: found.voices.filter((v) => !mine.has(v.id)),
    };
  }

  /** Adds one voice from the kids' list to the provider account; nothing else can be added. */
  async addKidsVoice(input: AddKidsVoice): Promise<{ voiceId: string; name: string }> {
    if (!this.voice.addLibraryVoice)
      throw unprocessable('NO_VOICE_LIBRARY', 'The voice provider has no voice library');
    const voice = (await this.kidsListFor(input.language)).voices.find(
      (v) => v.id === input.voiceId && v.ownerPublicId === input.ownerPublicId,
    );
    if (!voice) throw unprocessable('VOICE_NOT_LISTED', 'Pick a voice from the kids voice list');
    let voiceId: string;
    try {
      voiceId = await this.voice.addLibraryVoice(voice);
    } catch (err) {
      throw new AppError(
        HttpStatus.BAD_GATEWAY,
        'VOICE_PROVIDER_UNAVAILABLE',
        err instanceof MediaProviderError ? err.message : 'The voice could not be added',
      );
    }
    this.voiceCache = null; // the account's list changed
    return { voiceId, name: voice.name };
  }

  private async kidsListFor(language: string) {
    const voices = await this.kidsFor(language);
    if (voices.length || language === 'en') return { voices, language };
    return { voices: await this.kidsFor('en'), language: 'en' };
  }

  private async kidsFor(language: string): Promise<LibraryVoice[]> {
    const hit = this.kidsCache.get(language);
    if (hit && Date.now() - hit.at < VOICE_CACHE_MS) return hit.voices;
    try {
      const voices = (await this.voice.findKidsVoices?.(language)) ?? [];
      this.kidsCache.set(language, { at: Date.now(), voices });
      return voices;
    } catch {
      if (hit) return hit.voices;
      throw new AppError(
        HttpStatus.BAD_GATEWAY,
        'VOICE_PROVIDER_UNAVAILABLE',
        'Could not load kids voices from the voice provider just now. Try again in a moment.',
      );
    }
  }

  private async version(ownerId: string, id: string) {
    const v = assertFound(
      await this.prisma.scriptVersion.findFirst({
        where: { id, ownerId },
        include: { script: { include: { contentItem: true } } },
      }),
      'Script version',
    );
    const content = parseScriptContent(v.content);
    if (!content.success)
      throw unprocessable('INVALID_SCRIPT', 'This script version cannot be read');
    return {
      ...v,
      /** The whole parsed script (`script` is the database row it belongs to). */
      content: content.data,
      scenes: content.data.scenes,
      music: content.data.music,
      /** The video type the script was written for (KIDS_RHYME scripts can be sung). */
      mode: content.data.mode,
      item: v.script.contentItem,
    };
  }

  /**
   * 202. Media is made only from a script version without blocking issues, and for factual
   * content only while the verification it was written from is still current.
   */
  /**
   * Shared by media and rendering: the version must have no blocking issues and, for factual
   * content, the verification it was written from must still be current (server-side gate).
   */
  async producibleVersion(ownerId: string, versionId: string) {
    const v = await this.version(ownerId, versionId);
    if (v.item.status === 'ARCHIVED')
      throw conflict('ITEM_ARCHIVED', 'This content item is archived');
    if (!v.traceable)
      throw unprocessable(
        'SCRIPT_NOT_TRACEABLE',
        'This script version has blocking issues; fix them and save a new version first',
      );
    if (v.item.factCheck && v.item.contentType !== 'FICTIONAL') {
      if (!v.verificationSnapshotId)
        throw unprocessable(
          'SCRIPT_NOT_VERIFIED',
          'This script was not written from verified claims',
        );
      await this.gate.assertAllowed(ownerId, v.item.id, v.verificationSnapshotId);
    }
    return v;
  }

  async generate(ownerId: string, versionId: string, dto: GenerateMedia, requestId?: string) {
    const v = await this.producibleVersion(ownerId, versionId);
    if (dto.include.voice) {
      const { voices } = await this.voices();
      if (!voices.some((x) => x.id === dto.voiceId))
        throw unprocessable('UNKNOWN_VOICE', 'Choose one of the available voices');
    }
    const busy = await this.prisma.generationJob.count({
      where: { ownerId, entityType: MEDIA_ENTITY, entityId: v.id, status: { in: [...ACTIVE] } },
    });
    if (busy)
      throw conflict('MEDIA_IN_PROGRESS', 'Media is already being generated for this version');

    const correlationId = requestId ?? randomUUID();
    const job = await this.prisma.generationJob.create({
      data: {
        ownerId,
        type: VIDEO_JOBS.media,
        entityType: MEDIA_ENTITY,
        entityId: v.id,
        correlationId,
      },
    });
    const payload: MediaJobPayload = {
      schemaVersion: 1,
      correlationId,
      ownerId,
      entityId: v.id,
      generationJobId: job.id,
      data: { scriptVersionId: v.id, ...dto },
    };
    try {
      await this.queues.enqueue('video', VIDEO_JOBS.media, payload);
    } catch (err) {
      await this.prisma.generationJob.update({
        where: { id: job.id },
        data: { status: 'FAILED', error: 'Could not be queued', finishedAt: new Date() },
      });
      throw err;
    }
    return { job: toJobView(job) };
  }

  /** The media plan of a version: per scene its narration and visual, plus the subtitle track. */
  async get(ownerId: string, versionId: string) {
    const v = await this.version(ownerId, versionId);
    const [selections, job] = await Promise.all([
      this.prisma.mediaSelection.findMany({
        where: { ownerId, scriptVersionId: v.id },
        include: { asset: true },
      }),
      this.prisma.generationJob.findFirst({
        where: { ownerId, entityType: MEDIA_ENTITY, entityId: v.id },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const view = async (i: number, role: Role): Promise<AssetView | null> => {
      const s = selections.find((x) => x.sceneIndex === i && x.role === role);
      return s && s.asset.status === 'READY' ? this.assets.withPreview(s.asset) : null;
    };
    return {
      scriptVersionId: v.id,
      language: v.language,
      traceable: v.traceable,
      /** The script's music mood, or null when it has none. */
      music: v.music.mood === 'NONE' ? null : v.music.mood,
      mode: v.mode,
      scenes: await Promise.all(
        v.scenes.map(async (s, i) => ({
          index: i,
          kind: s.kind,
          narration: s.narration,
          visualPrompt: s.visualPrompt,
          motionPrompt: s.motionPrompt,
          durationSec: s.durationSec,
          sfx: s.sfx,
          shade: s.shade,
          voice: await view(i, 'VOICE'),
          visual: await view(i, 'VISUAL'),
        })),
      ),
      subtitles: await view(-1, 'SUBTITLES'),
      job: job ? toJobView(job) : null,
    };
  }

  /**
   * When each scene plays before a render: it lasts its narration (when voiced) or its planned
   * length, whichever is longer. `spoken` is the recording's own length.
   */
  private async plannedScenes(
    ownerId: string,
    v: { id: string; scenes: readonly { durationSec: number }[] },
  ) {
    const voices = await this.prisma.mediaSelection.findMany({
      where: { ownerId, scriptVersionId: v.id, role: 'VOICE' },
      include: { asset: { select: { durationSec: true, status: true } } },
    });
    let at = 0;
    return v.scenes.map((s, i) => {
      const voiced = voices.find((x) => x.sceneIndex === i && x.asset.status === 'READY');
      const spoken = voiced?.asset.durationSec ?? null;
      const start = at;
      at += Math.max(s.durationSec, spoken ?? 0);
      return { start, end: at, spoken };
    });
  }

  /**
   * The content package of a script version (P24-09): goals, timed scenes, image prompts, sound
   * and the text to post, as a Markdown document. Sources are listed only for facts that are
   * still verified.
   */
  async contentPackage(ownerId: string, versionId: string) {
    const v = await this.version(ownerId, versionId);
    const claims = v.claimIds.length
      ? await this.prisma.factClaim.findMany({
          where: { ownerId, id: { in: v.claimIds }, status: 'VERIFIED', removed: false },
          include: {
            evidence: {
              where: { stance: 'SUPPORTS', flagged: false, source: { excluded: false } },
              orderBy: { score: 'desc' },
              take: 3,
              include: { source: { select: { url: true, title: true, site: true } } },
            },
          },
        })
      : [];
    const sources: PackageSource[] = claims.flatMap((c) =>
      c.evidence.map((e) => ({
        fact: c.text,
        title: e.source.title ?? e.source.site,
        url: e.source.url,
      })),
    );
    return {
      body: contentPackageMarkdown({
        content: v.content,
        version: v.version,
        times: await this.plannedScenes(ownerId, v),
        sources,
      }),
      filename: `${fileStem(v.item.title)}-v${String(v.version)}-package.md`,
    };
  }

  /** SubRip subtitles for a script version before it is rendered, with planned timing. */
  async plannedSrt(ownerId: string, versionId: string) {
    const v = await this.version(ownerId, versionId);
    const times = await this.plannedScenes(ownerId, v);
    const segments = v.scenes.map((s, i) => ({
      start: times[i]?.start ?? 0,
      duration: times[i]?.spoken ?? s.durationSec,
      text: s.narration,
    }));
    return {
      body: toSrt(buildCues(segments.filter((s) => s.text.trim()))),
      filename: `${fileStem(v.item.title)}-v${String(v.version)}.srt`,
    };
  }

  /** Reuse: put any of the owner's ready assets of the right kind into a scene. */
  async select(
    ownerId: string,
    versionId: string,
    sceneIndex: number,
    role: Role,
    assetId: string,
  ) {
    const v = await this.version(ownerId, versionId);
    const valid =
      role === 'SUBTITLES' ? sceneIndex === -1 : sceneIndex >= 0 && sceneIndex < v.scenes.length;
    if (!valid) throw unprocessable('INVALID_SCENE', 'That scene does not exist in this version');
    const asset = await this.assets.getOwned(ownerId, assetId);
    if (asset.status !== 'READY') throw unprocessable('ASSET_NOT_READY', 'This asset is not ready');
    if (!ROLE_KINDS[role].includes(asset.kind))
      throw unprocessable(
        'WRONG_ASSET_KIND',
        `A ${role.toLowerCase()} needs ${ROLE_KINDS[role].join(' or ').toLowerCase()}`,
      );
    await this.prisma.mediaSelection.upsert({
      where: { scriptVersionId_sceneIndex_role: { scriptVersionId: v.id, sceneIndex, role } },
      create: { ownerId, scriptVersionId: v.id, sceneIndex, role, assetId },
      update: { assetId },
    });
    return this.get(ownerId, versionId);
  }
}
