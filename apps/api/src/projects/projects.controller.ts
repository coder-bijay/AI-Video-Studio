import { Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Put, Query } from '@nestjs/common';
import type { z } from 'zod';
import { assembleContext } from '@avs/ai-core';
import { POLICY_VERSION } from '@avs/verification-core';
import {
  DeleteProjectSchema,
  MotorcycleSchema,
  PageQuery,
  ProjectPatchSchema,
  ProjectSchema,
  ProjectWatermarkSchema,
  RuleOverrideSchema,
} from '@avs/validation';
import { assertOwnLogo } from '../videos/watermark';
import { CurrentUser, Db, Storage, ZodPipe, type AuthUser } from '../common/common';
import { audit } from '../common/audit';
import { ownedContentItem, ownedProject } from '../common/ownership';
import { page } from '../common/pagination';
import { deleteProject } from './project-deletion';

@Controller()
export class ProjectsController {
  constructor(
    private readonly db: Db,
    private readonly storage: Storage,
  ) {}

  /* ------------------------------ Phase 2 ------------------------------ */

  @Get('projects')
  async list(@CurrentUser() u: AuthUser, @Query(new ZodPipe(PageQuery)) q: PageQuery, @Query('status') status?: string) {
    const rows = await this.db.client.project.findMany({
      where: { ownerId: u.id, status: status === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE' },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: q.take + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      include: { _count: { select: { contentItems: true } }, audienceProfile: { select: { name: true } } },
    });
    return page(rows, q.take);
  }

  @Post('projects')
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(ProjectSchema)) body: z.infer<typeof ProjectSchema>) {
    if (body.audienceProfileId) await this.assertAudience(u.id, body.audienceProfileId);
    const p = await this.db.client.project.create({ data: { ...body, settings: body.settings as object, ownerId: u.id } });
    await audit(this.db.client, u.id, 'Project', p.id, 'created');
    return p;
  }

  @Get('projects/:id')
  async get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await ownedProject(this.db.client, u.id, id);
    return this.db.client.project.findUnique({
      where: { id },
      include: { audienceProfile: true, ruleOverrides: { include: { ruleSet: { select: { name: true } } } }, _count: { select: { contentItems: true } } },
    });
  }

  @Patch('projects/:id')
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(ProjectPatchSchema)) body: z.infer<typeof ProjectPatchSchema>) {
    await ownedProject(this.db.client, u.id, id);
    if (body.audienceProfileId) await this.assertAudience(u.id, body.audienceProfileId);
    const p = await this.db.client.project.update({ where: { id }, data: { ...body, settings: body.settings as object | undefined } });
    await audit(this.db.client, u.id, 'Project', id, 'updated', { fields: Object.keys(body) });
    return p;
  }

  /**
   * The project's default watermark (Make the video starts with it; auto mode uses it). Only this
   * key of the settings changes, so the rest of the project's settings are kept.
   */
  @Put('projects/:id/watermark')
  async setWatermark(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body(new ZodPipe(ProjectWatermarkSchema)) body: z.infer<typeof ProjectWatermarkSchema>,
  ) {
    const p = await ownedProject(this.db.client, u.id, id);
    await assertOwnLogo(this.db.client, u.id, body.watermark);
    const settings = { ...((p.settings as Record<string, unknown> | null) ?? {}), watermark: body.watermark };
    await this.db.client.project.update({ where: { id }, data: { settings } });
    await audit(this.db.client, u.id, 'Project', id, 'watermark_set', { on: body.watermark !== null });
    return { watermark: body.watermark };
  }

  /** Archive rather than hard-delete, so approved artifacts are never lost. */
  @Delete('projects/:id')
  async archive(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await ownedProject(this.db.client, u.id, id);
    await audit(this.db.client, u.id, 'Project', id, 'archived');
    return this.db.client.project.update({ where: { id }, data: { status: 'ARCHIVED' } });
  }

  /**
   * Permanently deletes a project, its videos and its own media files. The body must repeat the
   * project's name. Use archive (above) to hide a project without losing anything.
   */
  @Delete('projects/:id/permanent')
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(DeleteProjectSchema)) b: z.infer<typeof DeleteProjectSchema>) {
    return deleteProject(this.db.client, this.storage.client, u.id, id, b.confirmName);
  }

  /* ------------------------------ Phase 3 ------------------------------ */

  /** Shows the inherited vs overridden settings exactly as generation will see them. */
  @Get('projects/:id/resolved-settings')
  async resolved(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const p = await ownedProject(this.db.client, u.id, id);
    const [ruleSets, overrides, audience] = await Promise.all([
      this.db.client.contentRuleSet.findMany({ where: { ownerId: u.id, active: true } }),
      this.db.client.projectRuleOverride.findMany({ where: { projectId: id } }),
      p.audienceProfileId ? this.db.client.audienceProfile.findUnique({ where: { id: p.audienceProfileId } }) : null,
    ]);
    const ctx = assembleContext({
      globalRuleSets: ruleSets.map((r) => ({ id: r.id, name: r.name, version: r.version, rules: r.rules as string[] })),
      verificationPolicyVersion: POLICY_VERSION,
      audience: audience && { ...audience, safetyRules: audience.safetyRules as string[] },
      project: { id: p.id, name: p.name, category: p.category, tone: p.tone, visualStyle: p.visualStyle, settings: p.settings as Record<string, unknown> },
      overrides: overrides.map((o) => ({ ruleSetId: o.ruleSetId, version: o.version, override: o.override as Record<string, unknown> })),
      topic: '(preview)',
      researchSnapshotId: null,
      verifiedClaims: [],
      prompt: '',
      language: p.defaultLanguage,
      outputSchemaVersion: 'script.v1',
      provider: { name: 'preview', model: '-' },
    });
    return {
      settings: ctx.settings,
      rules: ctx.rules,
      rejectedOverrides: ctx.rejectedOverrides,
      inheritedRuleSets: ruleSets.map((r) => ({ id: r.id, name: r.name, version: r.version })),
    };
  }

  /** Overrides are versioned: each save writes version N+1. */
  @Put('projects/:id/rule-overrides')
  async setOverride(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(RuleOverrideSchema)) b: z.infer<typeof RuleOverrideSchema>) {
    await ownedProject(this.db.client, u.id, id);
    const rs = await this.db.client.contentRuleSet.findFirst({ where: { id: b.ruleSetId, ownerId: u.id } });
    if (!rs) throw new NotFoundException('Rule set not found');
    const last = await this.db.client.projectRuleOverride.findFirst({ where: { projectId: id, ruleSetId: b.ruleSetId }, orderBy: { version: 'desc' } });
    const o = await this.db.client.projectRuleOverride.create({
      data: { projectId: id, ruleSetId: b.ruleSetId, override: b.override as object, version: (last?.version ?? 0) + 1 },
    });
    await audit(this.db.client, u.id, 'Project', id, 'rule_override_set', { ruleSetId: b.ruleSetId, version: o.version });
    return o;
  }

  /* ---------------- Phase 2: optional motorcycle extension ---------------- */

  @Put('content-items/:id/motorcycle')
  async setMotorcycle(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(MotorcycleSchema)) b: z.infer<typeof MotorcycleSchema>) {
    await ownedContentItem(this.db.client, u.id, id);
    return this.db.client.$transaction(async (tx) => {
      const m = await tx.motorcycle.upsert({
        where: { contentItemId: id },
        update: { make: b.make, model: b.model, year: b.year },
        create: { contentItemId: id, make: b.make, model: b.model, year: b.year },
      });
      await tx.motorcycleSpecification.deleteMany({ where: { motorcycleId: m.id } });
      if (b.specifications.length) await tx.motorcycleSpecification.createMany({ data: b.specifications.map((s) => ({ ...s, motorcycleId: m.id })) });
      return tx.motorcycle.findUnique({ where: { id: m.id }, include: { specifications: true } });
    });
  }

  @Get('content-items/:id/motorcycle')
  async getMotorcycle(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await ownedContentItem(this.db.client, u.id, id);
    return this.db.client.motorcycle.findUnique({ where: { contentItemId: id }, include: { specifications: true } });
  }

  private async assertAudience(ownerId: string, id: string) {
    const a = await this.db.client.audienceProfile.findFirst({ where: { id, ownerId } });
    if (!a) throw new NotFoundException('Audience profile not found');
  }
}
