import { AFTER_SCRIPT, continueAuto } from '../content/auto-follow';
import { Body, ConflictException, Controller, Get, HttpCode, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { GenerateScriptSchema as Generate } from '@avs/validation';
import { StructuredScriptSchema } from '@avs/ai-core';
import { CurrentUser, Db, JobsService, ZodPipe, type AuthUser } from '../common/common';
import { ownedContentItem, ownedScriptVersion } from '../common/ownership';
import { GateService } from '../verification/gate.service';

const EditVersion = z.object({ content: StructuredScriptSchema });

@Controller()
export class ScriptsController {
  constructor(
    private readonly db: Db,
    private readonly jobs: JobsService,
    private readonly gate: GateService,
  ) {}

  /** Hard gate: refuses to enqueue factual script generation until verification passes. */
  @Post('content-items/:id/scripts/generate')
  @HttpCode(202)
  async generate(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(Generate)) b: z.infer<typeof Generate>) {
    const item = await ownedContentItem(this.db.client, u.id, id);
    if (!item.languages.includes(b.language)) throw new ConflictException(`Language ${b.language} is not enabled for this item`);
    const gate = await this.gate.evaluate(id);
    if (!gate.allowed)
      throw new ConflictException({
        message: `The facts are not ready yet: ${gate.blockers[0]?.reason ?? 'check the fact-check step'}`,
        blockers: gate.blockers,
      });
    return this.jobs.start(u.id, 'SCRIPT', 'script', { type: 'ContentItem', id }, { language: b.language, reportId: gate.reportId ?? undefined });
  }

  @Get('scripts/:id/versions')
  async versions(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const script = await this.db.client.script.findFirst({ where: { id, contentItem: { project: { ownerId: u.id } } } });
    if (!script) throw new NotFoundException('Script not found');
    return this.db.client.scriptVersion.findMany({ where: { scriptId: id }, orderBy: [{ language: 'asc' }, { version: 'desc' }] });
  }

  @Get('script-versions/:id')
  async getVersion(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return ownedScriptVersion(this.db.client, u.id, id);
  }

  /**
   * Versions are immutable: an edit creates version N+1. Every cited claim id
   * must exist in the version's finalized research snapshot and be allowed.
   */
  @Patch('script-versions/:id')
  async edit(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(EditVersion)) b: z.infer<typeof EditVersion>) {
    const v = await ownedScriptVersion(this.db.client, u.id, id);
    const cited = new Set(b.content.scenes.flatMap((s) => s.claimIds));
    if (cited.size > 0) {
      if (!v.researchReportId) throw new ConflictException('This script has no research snapshot to cite claims from');
      const ok = await this.db.client.factClaim.findMany({
        where: { id: { in: [...cited] }, reportId: v.researchReportId, removed: false, status: { in: ['VERIFIED', 'NOT_APPLICABLE'] } },
        select: { id: true },
      });
      const okIds = new Set(ok.map((c) => c.id));
      const bad = [...cited].filter((c) => !okIds.has(c));
      if (bad.length) throw new ConflictException({ message: 'Script cites claims that are not verified in its snapshot', claimIds: bad });
    }
    const latest = await this.db.client.scriptVersion.findFirst({
      where: { scriptId: v.scriptId, language: v.language },
      orderBy: { version: 'desc' },
    });
    const created = await this.db.client.$transaction(async (tx) => {
      await tx.scriptVersion.updateMany({ where: { scriptId: v.scriptId, language: v.language, status: 'DRAFT' }, data: { status: 'SUPERSEDED' } });
      return tx.scriptVersion.create({
        data: {
          scriptId: v.scriptId,
          version: (latest?.version ?? 0) + 1,
          language: v.language,
          content: b.content as object,
          researchReportId: v.researchReportId,
          generationContext: { ...(v.generationContext as object), editedBy: u.id, editedFrom: v.id },
        },
      });
    });
    // Auto mode: the edited script gets its own video (photos, voice, render) without more clicks.
    const item = v.script.contentItem;
    if (item.mode === 'AUTO' && (AFTER_SCRIPT as readonly string[]).includes(item.status) && v.language === (item.languages[0] ?? 'en'))
      await continueAuto(this.db.client, this.jobs, u.id, item.id, { status: 'SCRIPTED' });
    return created;
  }
}
