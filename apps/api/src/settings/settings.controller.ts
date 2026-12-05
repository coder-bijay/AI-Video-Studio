import { Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import type { z } from 'zod';
import { AudienceSchema, RuleSetSchema as RuleSetBody } from '@avs/validation';
import { POLICY_VERSION } from '@avs/verification-core';
import { DEFAULT_OUTPUT } from '@avs/shared-types';
import { storageConfigured } from '@avs/config';
import { searchProviderName } from '@avs/ai-core';
import { AI, config, CurrentUser, Db, ZodPipe, type AuthUser } from '../common/common';

@Controller()
export class SettingsController {
  constructor(
    private readonly db: Db,
    private readonly ai: AI,
  ) {}

  /** Non-secret view of platform defaults and which providers are configured. */
  @Get('settings/global')
  global() {
    return {
      policyVersion: POLICY_VERSION,
      output: DEFAULT_OUTPUT,
      providers: {
        // name "mock": no AI key is set, so ideas get placeholder facts and template scripts.
        text: { name: this.ai.text.name, model: this.ai.text.model },
        // "none": "Find sources" cannot search; each fact needs a link added by hand.
        search: { name: searchProviderName(config, this.ai.text.name) },
        storage: { configured: storageConfigured(config) },
        voice: { configured: !!this.ai.voice, name: this.ai.voice?.name ?? null },
        // No AI image provider is chosen yet (owner decision); stock images and uploads cover visuals.
        image: { configured: false },
      },
    };
  }

  /* Content rules are versioned: an update writes version N+1 and deactivates N. */
  @Get('content-rules')
  rules(@CurrentUser() u: AuthUser) {
    return this.db.client.contentRuleSet.findMany({ where: { ownerId: u.id }, orderBy: [{ name: 'asc' }, { version: 'desc' }] });
  }

  @Post('content-rules')
  createRules(@CurrentUser() u: AuthUser, @Body(new ZodPipe(RuleSetBody)) b: z.infer<typeof RuleSetBody>) {
    return this.db.client.contentRuleSet.create({ data: { ownerId: u.id, name: b.name, rules: b.rules, active: b.active } });
  }

  @Patch('content-rules/:id')
  async updateRules(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(RuleSetBody)) b: z.infer<typeof RuleSetBody>) {
    const cur = await this.db.client.contentRuleSet.findFirst({ where: { id, ownerId: u.id } });
    if (!cur) throw new NotFoundException('Rule set not found');
    return this.db.client.$transaction(async (tx) => {
      await tx.contentRuleSet.update({ where: { id }, data: { active: false } });
      return tx.contentRuleSet.create({ data: { ownerId: u.id, name: cur.name, version: cur.version + 1, rules: b.rules, active: b.active } });
    });
  }

  @Get('audience-profiles')
  audiences(@CurrentUser() u: AuthUser) {
    return this.db.client.audienceProfile.findMany({ where: { ownerId: u.id }, orderBy: { name: 'asc' } });
  }

  @Post('audience-profiles')
  createAudience(@CurrentUser() u: AuthUser, @Body(new ZodPipe(AudienceSchema)) b: z.infer<typeof AudienceSchema>) {
    return this.db.client.audienceProfile.create({ data: { ...b, ownerId: u.id } });
  }

  @Patch('audience-profiles/:id')
  async updateAudience(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(AudienceSchema)) b: z.infer<typeof AudienceSchema>) {
    const cur = await this.db.client.audienceProfile.findFirst({ where: { id, ownerId: u.id } });
    if (!cur) throw new NotFoundException('Audience profile not found');
    return this.db.client.audienceProfile.update({ where: { id }, data: { ...b, version: cur.version + 1 } });
  }

  @Delete('audience-profiles/:id')
  async deleteAudience(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const cur = await this.db.client.audienceProfile.findFirst({ where: { id, ownerId: u.id }, include: { _count: { select: { projects: true } } } });
    if (!cur) throw new NotFoundException('Audience profile not found');
    if (cur._count.projects > 0) throw new NotFoundException('Profile is in use by a project');
    await this.db.client.audienceProfile.delete({ where: { id } });
    return { ok: true };
  }
}
