import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient, ProjectRuleOverride } from '@uvs/database';
import {
  contentHash,
  PLATFORM_POLICY_VERSION,
  resolveRules,
  type RuleLayerInput,
  type RulesLayer,
} from '@uvs/verification-core';
import type { createContextSnapshotSchema, putProjectOverrideSchema, z } from '@uvs/validation';
import { AudiencesService } from '../audiences/audiences.service.js';
import { AppError, conflict } from '../common/errors.js';
import { assertFound, ownedById } from '../common/owner-scope.js';
import { ContentRulesService } from '../content-rules/content-rules.service.js';
import { PRISMA } from '../infra/tokens.js';
import { ProjectsService } from '../projects/projects.service.js';
import { SettingsService } from '../settings/settings.service.js';

const overrideView = (o: ProjectRuleOverride | null) =>
  o
    ? {
        id: o.id,
        version: o.version,
        override: o.override as RulesLayer,
        note: o.note,
        createdAt: o.createdAt.toISOString(),
      }
    : null;

const overrideLayer = (o: ProjectRuleOverride): RuleLayerInput => ({
  kind: 'project',
  id: o.id,
  label: `Project override v${o.version}`,
  version: o.version,
  rules: o.override as RulesLayer,
});

@Injectable()
export class ProjectRulesService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly projects: ProjectsService,
    private readonly rules: ContentRulesService,
    private readonly audiences: AudiencesService,
    private readonly settings: SettingsService,
  ) {}

  private latestOverride(projectId: string) {
    return this.prisma.projectRuleOverride.findFirst({
      where: { projectId },
      orderBy: { version: 'desc' },
    });
  }

  async getOverride(ownerId: string, projectId: string) {
    const p = await this.projects.get(ownerId, projectId);
    const history = await this.prisma.projectRuleOverride.findMany({
      where: { projectId: p.id },
      orderBy: { version: 'desc' },
    });
    return { current: overrideView(history[0] ?? null), history: history.map(overrideView) };
  }

  /** Inherited layers (everything below the project override). */
  private async inherited(ownerId: string, audienceProfileId: string | null) {
    const globals = await this.rules.activeLayers(ownerId);
    const audience = await this.audiences.layerFor(ownerId, audienceProfileId);
    return { layers: audience ? [...globals, audience.layer] : globals, audience };
  }

  async putOverride(
    ownerId: string,
    projectId: string,
    input: z.output<typeof putProjectOverrideSchema>,
  ) {
    const p = await this.projects.getActive(ownerId, projectId);
    const { layers } = await this.inherited(ownerId, p.audienceProfileId);
    const prev = await this.latestOverride(p.id);
    const version = (prev?.version ?? 0) + 1;
    const candidate: RuleLayerInput = {
      kind: 'project',
      id: 'candidate',
      label: `Project override v${version}`,
      version,
      rules: input.override,
    };
    const own = resolveRules([...layers, candidate]).violations.filter(
      (v) => v.layer === candidate.label,
    );
    if (own.length) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'OVERRIDE_WEAKENS_POLICY',
        'This override would weaken an inherited safety or verification rule',
        own,
      );
    }
    try {
      await this.prisma.projectRuleOverride.create({
        data: { ownerId, projectId: p.id, version, override: input.override, note: input.note },
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002')
        throw conflict('VERSION_CONFLICT', 'Override changed; reload and try again');
      throw e;
    }
    return this.getOverride(ownerId, p.id);
  }

  /** Full effective context for a project, computed now (not persisted). */
  async resolve(ownerId: string, projectId: string) {
    const p = await this.projects.get(ownerId, projectId);
    const [{ layers, audience }, override, ws] = await Promise.all([
      this.inherited(ownerId, p.audienceProfileId),
      this.latestOverride(p.id),
      this.settings.getRaw(ownerId),
    ]);
    const resolution = resolveRules(override ? [...layers, overrideLayer(override)] : layers);
    const settings = (p.settings ?? {}) as {
      targetDurationSec?: number;
      tone?: string;
      customInstructions?: string;
    };
    return {
      projectId: p.id,
      platformVersion: PLATFORM_POLICY_VERSION,
      ...resolution,
      defaults: {
        channelName: ws.channelName,
        language: p.defaultLanguage,
        languages: p.languages,
        durationSec: settings.targetDurationSec ?? ws.defaultDurationSec,
        visualStyle: p.visualStyle || ws.defaultVisualStyle,
        tone: settings.tone || audience?.version.tone || resolution.rules.style.tone,
        category: p.category,
      },
      audience: audience
        ? {
            id: p.audienceProfileId,
            name: audience.name,
            version: audience.version.version,
            ageMin: audience.version.ageMin,
            ageMax: audience.version.ageMax,
            readingLevel: audience.version.readingLevel,
            tone: audience.version.tone,
            visualGuidance: audience.version.visualGuidance,
            safetyNotes: audience.version.safetyNotes,
          }
        : null,
    };
  }

  /** Freeze the effective context so later rule edits never change what a run used. */
  async snapshot(
    ownerId: string,
    projectId: string,
    input: z.output<typeof createContextSnapshotSchema>,
  ) {
    const ctx = await this.resolve(ownerId, projectId);
    if (input.contentItemId) {
      const item = await this.prisma.contentItem.findFirst({
        where: { ...ownedById(input.contentItemId, ownerId), projectId: ctx.projectId },
      });
      assertFound(item, 'Content item');
    }
    const { layers, violations: _v, ...rest } = ctx;
    const context = { ...rest, layers };
    const hash = contentHash({ context, layers });
    const s = await this.prisma.contextSnapshot.create({
      data: {
        ownerId,
        projectId: ctx.projectId,
        contentItemId: input.contentItemId ?? null,
        purpose: input.purpose,
        platformVersion: ctx.platformVersion,
        layers: layers as unknown as Prisma.InputJsonArray,
        context: context as unknown as Prisma.InputJsonObject,
        hash,
      },
    });
    return snapshotView(s);
  }

  async getSnapshot(ownerId: string, id: string) {
    return snapshotView(
      assertFound(
        await this.prisma.contextSnapshot.findFirst({ where: ownedById(id, ownerId) }),
        'Context snapshot',
      ),
    );
  }
}

type Snapshot = Awaited<ReturnType<PrismaClient['contextSnapshot']['create']>>;
const snapshotView = (s: Snapshot) => ({
  id: s.id,
  projectId: s.projectId,
  contentItemId: s.contentItemId,
  purpose: s.purpose,
  platformVersion: s.platformVersion,
  layers: s.layers,
  context: s.context,
  hash: s.hash,
  createdAt: s.createdAt.toISOString(),
});
