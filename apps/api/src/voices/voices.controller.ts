import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { z } from 'zod';
import type { Language } from '@avs/shared-types';
import {
  applyPronunciation,
  DEFAULT_VOICE_ID,
  isKidsVoice,
  resolveVoiceSettings,
  type LibraryVoice,
  type VoiceOption,
  type VoiceSettingsInput,
} from '@avs/ai-core';
import { Prisma, type PrismaClient } from '@avs/database';
import { AddKidsVoiceSchema, ContentItemVoiceSchema, KidsVoicesQuerySchema, VoicePreviewSchema, VoiceSettingsSchema } from '@avs/validation';
import { AI, CurrentUser, Db, logger, ZodPipe, type AuthUser } from '../common/common';
import { audit } from '../common/audit';
import { ownedContentItem, ownedProject } from '../common/ownership';

/** Built-in preview lines; other languages preview the person's own sample text (or English). */
const SAMPLE_TEXT: Partial<Record<Language, string>> = {
  en: 'Hi! This is how your videos will sound with this voice.',
  ne: 'नमस्ते! यो आवाजमा तपाईंका भिडियोहरू यस्तै सुनिनेछन्।',
};
const VOICE_LIST_TTL_MS = 10 * 60_000;

/** Phase 8 — voice catalogue, billed previews, and project / content-item voice settings. */
@Controller()
export class VoicesController {
  private cache: { at: number; voices: VoiceOption[] } | null = null;
  /** Kids' library voices per language (the library changes slowly; searching it is not free of latency). */
  private kidsCache = new Map<string, { at: number; voices: LibraryVoice[] }>();

  constructor(
    private readonly db: Db,
    private readonly ai: AI,
  ) {}

  /** The provider's voices (cached; the list is per API key, not per user). */
  @Get('voices')
  async list() {
    const provider = this.ai.voice;
    if (!provider) return { configured: false, provider: null, defaultVoiceId: DEFAULT_VOICE_ID, voices: [] as (VoiceOption & { kids: boolean })[] };
    if (!this.cache || Date.now() - this.cache.at > VOICE_LIST_TTL_MS) {
      try {
        this.cache = { at: Date.now(), voices: await provider.listVoices() };
      } catch (e) {
        logger.warn('voice list failed', { provider: provider.name, err: (e as Error).message, servedStale: !!this.cache });
        // A short provider or network outage should not hide voices we already know about.
        if (!this.cache) throw new BadGatewayException('Could not reach the voice provider just now. Your key is set; try again in a moment.');
      }
    }
    // `kids` marks voices meant for children's videos so the picker can group them first.
    return {
      configured: true,
      provider: provider.name,
      defaultVoiceId: DEFAULT_VOICE_ID,
      voices: this.cache.voices.map((v) => ({ ...v, kids: isKidsVoice(v) })),
    };
  }

  /** Kids' voices from the provider's shared library for a language, minus those already in the account. */
  @Get('voices/kids')
  async kids(@Query(new ZodPipe(KidsVoicesQuerySchema)) q: z.infer<typeof KidsVoicesQuerySchema>) {
    const provider = this.ai.voice;
    if (!provider?.findKidsVoices) return { available: false, voices: [] as LibraryVoice[] };
    const { voices: found, language } = await this.kidsListFor(q.language);
    const mine = new Set((this.cache?.voices ?? []).map((v) => v.id));
    // `language` differs from the one asked for when the library has none in it (the model still speaks it).
    return { available: true, language, voices: found.filter((v) => !mine.has(v.id)) };
  }

  /** Adds a listed kids' voice to the provider account so it can narrate; only voices from the list. */
  @Post('voices/kids/add')
  @HttpCode(201)
  async addKids(@CurrentUser() u: AuthUser, @Body(new ZodPipe(AddKidsVoiceSchema)) b: z.infer<typeof AddKidsVoiceSchema>) {
    const provider = this.ai.voice;
    if (!provider?.addLibraryVoice) throw new ServiceUnavailableException('The voice provider has no voice library.');
    const voice = (await this.kidsListFor(b.language)).voices.find((v) => v.id === b.voiceId && v.ownerPublicId === b.ownerPublicId);
    if (!voice) throw new BadRequestException('That voice is not in the kids voice list. Pick one from the list.');
    let voiceId: string;
    try {
      voiceId = await provider.addLibraryVoice(voice.ownerPublicId, voice.id, voice.name);
    } catch (e) {
      logger.warn('adding a library voice failed', { provider: provider.name, err: (e as Error).message });
      throw new BadGatewayException((e as Error).message);
    }
    this.cache = null; // the account's list changed
    await audit(this.db.client, u.id, 'Voice', voiceId, 'kids_voice_added', { name: voice.name, language: b.language });
    return { voiceId, name: voice.name };
  }

  /** Kids' voices for a language; English ones when the library has none in it (multilingual models speak it). */
  private async kidsListFor(language: string): Promise<{ voices: LibraryVoice[]; language: string }> {
    const voices = await this.kidsFor(language);
    if (voices.length || language === 'en') return { voices, language };
    return { voices: await this.kidsFor('en'), language: 'en' };
  }

  private async kidsFor(language: string): Promise<LibraryVoice[]> {
    const provider = this.ai.voice;
    const hit = this.kidsCache.get(language);
    if (hit && Date.now() - hit.at < VOICE_LIST_TTL_MS) return hit.voices;
    try {
      const voices = (await provider?.findKidsVoices?.(language)) ?? [];
      this.kidsCache.set(language, { at: Date.now(), voices });
      return voices;
    } catch (e) {
      logger.warn('kids voice search failed', { provider: provider?.name, err: (e as Error).message });
      throw new BadGatewayException('Could not load kids voices from the provider. Try again shortly.');
    }
  }

  /** Synthesises a short sample with the exact settings the render would use. */
  @Post('voices/preview')
  async preview(@CurrentUser() u: AuthUser, @Body(new ZodPipe(VoicePreviewSchema)) b: z.infer<typeof VoicePreviewSchema>) {
    const provider = this.ai.voice;
    if (!provider) throw new ServiceUnavailableException('No voice provider is configured. Set ELEVENLABS_API_KEY to enable narration.');
    if (b.projectId) await ownedProject(this.db.client, u.id, b.projectId);

    const spokenText = applyPronunciation(b.text ?? SAMPLE_TEXT[b.language] ?? SAMPLE_TEXT.en ?? '', b.pronunciation);
    const start = Date.now();
    const usage = {
      ownerId: u.id,
      projectId: b.projectId ?? null,
      provider: provider.name,
      model: provider.model,
      operation: 'tts_preview',
      units: spokenText.length,
      unitType: 'characters',
    };
    try {
      const audio = await provider.synthesize(spokenText, { voiceId: b.voiceId, language: b.language, pace: b.pace });
      await this.db.client.usageEvent.create({ data: { ...usage, latencyMs: Date.now() - start } });
      return { spokenText, audio: `data:audio/mpeg;base64,${audio.toString('base64')}` };
    } catch (e) {
      await this.db.client.usageEvent.create({ data: { ...usage, latencyMs: Date.now() - start, success: false } });
      logger.warn('voice preview failed', { provider: provider.name, err: (e as Error).message });
      throw new BadGatewayException('The voice provider could not generate a preview.');
    }
  }

  @Get('projects/:id/voice')
  async projectVoice(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const p = await ownedProject(this.db.client, u.id, id);
    const settings = p.settings as Record<string, unknown>;
    return { saved: settings.voice ?? null, resolved: resolveVoiceSettings({ projectSettings: settings, overrides: await overridesFor(this.db.client, id) }) };
  }

  /** Sets the project's default voice. Replaces the legacy bare `settings.voiceId`. */
  @Put('projects/:id/voice')
  async setProjectVoice(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(VoiceSettingsSchema)) b: z.infer<typeof VoiceSettingsSchema>) {
    const p = await ownedProject(this.db.client, u.id, id);
    const { voiceId: _legacy, ...rest } = p.settings as Record<string, unknown>;
    await this.db.client.project.update({ where: { id }, data: { settings: { ...rest, voice: b } as object } });
    await audit(this.db.client, u.id, 'Project', id, 'voice_set', {
      voiceId: b.voiceId,
      pace: b.pace,
      pronunciationEntries: Object.keys(b.pronunciation).length,
    });
    return this.projectVoice(u, id);
  }

  @Get('content-items/:id/voice')
  async itemVoice(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const item = await ownedContentItem(this.db.client, u.id, id);
    const saved = (item.voiceSettings ?? null) as VoiceSettingsInput | null;
    const projectSettings = item.project.settings as Record<string, unknown>;
    const overrides = await overridesFor(this.db.client, item.projectId);
    return {
      saved,
      resolved: resolveVoiceSettings({ projectSettings, overrides, item: saved }),
      inherited: resolveVoiceSettings({ projectSettings, overrides }),
    };
  }

  /** Per-item override; a `null` body goes back to inheriting the project voice. Affects future renders only. */
  @Put('content-items/:id/voice')
  async setItemVoice(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body(new ZodPipe(ContentItemVoiceSchema)) b: z.infer<typeof ContentItemVoiceSchema>,
  ) {
    await ownedContentItem(this.db.client, u.id, id);
    const empty = !b || (b.voiceId === undefined && b.pace === undefined && (!b.pronunciation || !Object.keys(b.pronunciation).length));
    // Prisma needs DbNull (not JS null) to clear a nullable Json column.
    await this.db.client.contentItem.update({ where: { id }, data: { voiceSettings: empty ? Prisma.DbNull : (b as object) } });
    await audit(
      this.db.client,
      u.id,
      'ContentItem',
      id,
      empty ? 'voice_cleared' : 'voice_set',
      empty ? {} : { voiceId: b?.voiceId ?? null, pace: b?.pace ?? null },
    );
    return this.itemVoice(u, id);
  }
}

async function overridesFor(db: PrismaClient, projectId: string) {
  const rows = await db.projectRuleOverride.findMany({ where: { projectId } });
  return rows.map((o) => ({ ruleSetId: o.ruleSetId, version: o.version, override: o.override as Record<string, unknown> }));
}
