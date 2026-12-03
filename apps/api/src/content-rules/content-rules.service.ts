import { Inject, Injectable } from '@nestjs/common';
import type { ContentRuleSet, ContentRuleSetVersion, PrismaClient } from '@uvs/database';
import type { RuleLayerInput, RulesLayer } from '@uvs/verification-core';
import type {
  createRuleSetSchema,
  createRuleSetVersionSchema,
  updateRuleSetSchema,
  z,
} from '@uvs/validation';
import { conflict, notFound } from '../common/errors.js';
import { assertNoWeakening } from '../common/policy.js';
import { assertFound, ownedById } from '../common/owner-scope.js';
import { PRISMA } from '../infra/tokens.js';

type SetWithVersions = ContentRuleSet & { versions: ContentRuleSetVersion[] };

export const toRuleSetView = (s: SetWithVersions) => ({
  id: s.id,
  name: s.name,
  description: s.description,
  active: s.active,
  activeVersion: s.activeVersion,
  latestVersion: s.latestVersion,
  activatedAt: s.activatedAt?.toISOString() ?? null,
  createdAt: s.createdAt.toISOString(),
  updatedAt: s.updatedAt.toISOString(),
  versions: s.versions
    .sort((a, b) => b.version - a.version)
    .map((v) => ({
      id: v.id,
      version: v.version,
      rules: v.rules as RulesLayer,
      note: v.note,
      createdAt: v.createdAt.toISOString(),
    })),
});

const label = (s: Pick<ContentRuleSet, 'name'>, version: number) => `Global: ${s.name} v${version}`;

@Injectable()
export class ContentRulesService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async list(ownerId: string) {
    const sets = await this.prisma.contentRuleSet.findMany({
      where: { ownerId },
      include: { versions: true },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
    });
    return sets.map(toRuleSetView);
  }

  async get(ownerId: string, id: string): Promise<SetWithVersions> {
    return assertFound(
      await this.prisma.contentRuleSet.findFirst({
        where: ownedById(id, ownerId),
        include: { versions: true },
      }),
      'Rule set',
    );
  }

  /** A global rule set on its own must not go below the platform baseline. */
  private check(name: string, version: number, rules: RulesLayer) {
    assertNoWeakening([], {
      kind: 'global',
      id: 'candidate',
      label: label({ name }, version),
      version,
      rules,
    });
  }

  async create(ownerId: string, input: z.output<typeof createRuleSetSchema>) {
    this.check(input.name, 1, input.rules);
    return this.prisma.contentRuleSet.create({
      data: {
        ownerId,
        name: input.name,
        description: input.description,
        latestVersion: 1,
        versions: { create: { version: 1, rules: input.rules, note: input.note } },
      },
      include: { versions: true },
    });
  }

  async update(ownerId: string, id: string, input: z.output<typeof updateRuleSetSchema>) {
    const s = await this.get(ownerId, id);
    return this.prisma.contentRuleSet.update({
      where: { id: s.id },
      data: input,
      include: { versions: true },
    });
  }

  /** Versions are immutable: editing rules always appends a new version. */
  async addVersion(
    ownerId: string,
    id: string,
    input: z.output<typeof createRuleSetVersionSchema>,
  ) {
    const s = await this.get(ownerId, id);
    const version = s.latestVersion + 1;
    this.check(s.name, version, input.rules);
    return this.prisma.$transaction(async (tx) => {
      // Conditional update guards against two concurrent edits creating the same version.
      const bumped = await tx.contentRuleSet.updateMany({
        where: { id: s.id, latestVersion: s.latestVersion },
        data: {
          latestVersion: version,
          ...(input.activate
            ? { active: true, activeVersion: version, activatedAt: s.activatedAt ?? new Date() }
            : {}),
        },
      });
      if (bumped.count === 0)
        throw conflict('VERSION_CONFLICT', 'Rule set changed; reload and try again');
      await tx.contentRuleSetVersion.create({
        data: { ruleSetId: s.id, version, rules: input.rules, note: input.note },
      });
      return tx.contentRuleSet.findUniqueOrThrow({
        where: { id: s.id },
        include: { versions: true },
      });
    });
  }

  async activate(ownerId: string, id: string, version: number) {
    const s = await this.get(ownerId, id);
    if (!s.versions.some((v) => v.version === version)) throw notFound('Rule set version');
    return this.prisma.contentRuleSet.update({
      where: { id: s.id },
      data: {
        active: true,
        activeVersion: version,
        activatedAt: s.active ? s.activatedAt : new Date(),
      },
      include: { versions: true },
    });
  }

  async deactivate(ownerId: string, id: string) {
    const s = await this.get(ownerId, id);
    return this.prisma.contentRuleSet.update({
      where: { id: s.id },
      data: { active: false, activeVersion: null, activatedAt: null },
      include: { versions: true },
    });
  }

  /** Active global layers in deterministic order: activation time, then id. */
  async activeLayers(ownerId: string): Promise<RuleLayerInput[]> {
    const sets = await this.prisma.contentRuleSet.findMany({
      where: { ownerId, active: true, activeVersion: { not: null } },
      include: { versions: true },
      orderBy: [{ activatedAt: 'asc' }, { id: 'asc' }],
    });
    return sets.flatMap((s) => {
      const v = s.versions.find((x) => x.version === s.activeVersion);
      return v
        ? [
            {
              kind: 'global' as const,
              id: v.id,
              label: label(s, v.version),
              version: v.version,
              rules: v.rules as RulesLayer,
            },
          ]
        : [];
    });
  }
}
