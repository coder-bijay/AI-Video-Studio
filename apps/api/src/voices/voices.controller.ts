import { BadGatewayException, Body, Controller, Get, Param, Post, Put, ServiceUnavailableException } from '@nestjs/common';
import type { z } from 'zod';
import type { Language } from '@avs/shared-types';
import { applyPronunciation, DEFAULT_VOICE_ID, resolveVoiceSettings, type VoiceOption, type VoiceSettingsInput } from '@avs/ai-core';
import { Prisma, type PrismaClient } from '@avs/database';
import { ContentItemVoiceSchema, VoicePreviewSchema, VoiceSettingsSchema } from '@avs/validation';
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

  constructor(
    private readonly db: Db,
    private readonly ai: AI,
  ) {}

  /** The provider's voices (cached; the list is per API key, not per user). */
  @Get('voices')
  async list() {
    const provider = this.ai.voice;
    if (!provider) return { configured: false, provider: null, defaultVoiceId: DEFAULT_VOICE_ID, voices: [] as VoiceOption[] };
    if (!this.cache || Date.now() - this.cache.at > VOICE_LIST_TTL_MS) {
      try {
        this.cache = { at: Date.now(), voices: await provider.listVoices() };
      } catch (e) {
        logger.warn('voice list failed', { provider: provider.name, err: (e as Error).message });
        throw new BadGatewayException('Could not load voices from the provider. Try again shortly.');
      }
    }
    return { configured: true, provider: provider.name, defaultVoiceId: DEFAULT_VOICE_ID, voices: this.cache.voices };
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
