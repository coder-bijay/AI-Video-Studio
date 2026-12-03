import { Inject, Injectable } from '@nestjs/common';
import type { AudienceProfile, AudienceProfileVersion, Prisma, PrismaClient } from '@uvs/database';
import type { RuleLayerInput, RulesLayer } from '@uvs/verification-core';
import type { createAudienceProfileSchema, createAudienceVersionSchema, z } from '@uvs/validation';
import { conflict } from '../common/errors.js';
import { assertNoWeakening } from '../common/policy.js';
import { assertFound, ownedById } from '../common/owner-scope.js';
import { PRISMA } from '../infra/tokens.js';

type ProfileWithVersions = AudienceProfile & { versions: AudienceProfileVersion[] };
type AudienceInput = z.output<typeof createAudienceVersionSchema>;

const versionView = (v: AudienceProfileVersion) => ({
  id: v.id,
  version: v.version,
  ageMin: v.ageMin,
  ageMax: v.ageMax,
  readingLevel: v.readingLevel,
  tone: v.tone,
  visualGuidance: v.visualGuidance,
  safetyNotes: v.safetyNotes,
  rules: v.rules as RulesLayer,
  createdAt: v.createdAt.toISOString(),
});

export const toAudienceView = (p: ProfileWithVersions) => {
  const versions = [...p.versions].sort((a, b) => b.version - a.version).map(versionView);
  return {
    id: p.id,
    name: p.name,
    latestVersion: p.latestVersion,
    archived: p.archivedAt !== null,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    current: versions[0] ?? null,
    versions,
  };
};

/**
 * Audience age implies minimum safety settings: under-18 audiences are always age-appropriate,
 * and under-13 audiences allow no violence. Explicit rules can only add to this.
 */
export function deriveAudienceRules(input: Pick<AudienceInput, 'ageMax' | 'rules'>): RulesLayer {
  const rules = structuredClone(input.rules);
  if (input.ageMax !== null && input.ageMax < 18) {
    rules.safety = { ...rules.safety, ageAppropriate: true };
    if (input.ageMax < 13) rules.safety.maxViolence = 'none';
    else if (rules.safety.maxViolence !== 'none') rules.safety.maxViolence = 'mild';
  }
  return rules;
}

const label = (name: string, version: number) => `Audience: ${name} v${version}`;

@Injectable()
export class AudiencesService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async list(ownerId: string, includeArchived: boolean) {
    const profiles = await this.prisma.audienceProfile.findMany({
      where: { ownerId, ...(includeArchived ? {} : { archivedAt: null }) },
      include: { versions: true },
      orderBy: { name: 'asc' },
    });
    return profiles.map(toAudienceView);
  }

  async get(ownerId: string, id: string): Promise<ProfileWithVersions> {
    return assertFound(
      await this.prisma.audienceProfile.findFirst({
        where: ownedById(id, ownerId),
        include: { versions: true },
      }),
      'Audience profile',
    );
  }

  private versionData(name: string, version: number, input: AudienceInput) {
    const rules = deriveAudienceRules(input);
    assertNoWeakening([], {
      kind: 'audience',
      id: 'candidate',
      label: label(name, version),
      version,
      rules,
    });
    const { name: _name, rules: _rules, ...fields } = input;
    return { ...fields, version, rules: rules as Prisma.InputJsonObject };
  }

  async create(ownerId: string, input: z.output<typeof createAudienceProfileSchema>) {
    return this.prisma.audienceProfile.create({
      data: {
        ownerId,
        name: input.name,
        latestVersion: 1,
        versions: { create: this.versionData(input.name, 1, input) },
      },
      include: { versions: true },
    });
  }

  async addVersion(ownerId: string, id: string, input: AudienceInput) {
    const p = await this.get(ownerId, id);
    const version = p.latestVersion + 1;
    const name = input.name ?? p.name;
    const data = this.versionData(name, version, input);
    return this.prisma.$transaction(async (tx) => {
      const bumped = await tx.audienceProfile.updateMany({
        where: { id: p.id, latestVersion: p.latestVersion },
        data: { latestVersion: version, name },
      });
      if (bumped.count === 0)
        throw conflict('VERSION_CONFLICT', 'Audience profile changed; reload and try again');
      await tx.audienceProfileVersion.create({ data: { ...data, profileId: p.id } });
      return tx.audienceProfile.findUniqueOrThrow({
        where: { id: p.id },
        include: { versions: true },
      });
    });
  }

  async setArchived(ownerId: string, id: string, archived: boolean) {
    const p = await this.get(ownerId, id);
    return this.prisma.audienceProfile.update({
      where: { id: p.id },
      data: { archivedAt: archived ? (p.archivedAt ?? new Date()) : null },
      include: { versions: true },
    });
  }

  /** Must be owned and not archived to be newly assigned to a project. */
  async assertSelectable(ownerId: string, id: string) {
    const p = await this.get(ownerId, id);
    if (p.archivedAt) throw conflict('AUDIENCE_ARCHIVED', 'This audience profile is archived');
  }

  async layerFor(
    ownerId: string,
    id: string | null,
  ): Promise<{ layer: RuleLayerInput; version: AudienceProfileVersion; name: string } | null> {
    if (!id) return null;
    const p = await this.prisma.audienceProfile.findFirst({
      where: ownedById(id, ownerId),
      include: { versions: true },
    });
    const v = p?.versions.find((x) => x.version === p.latestVersion);
    if (!p || !v) return null;
    return {
      name: p.name,
      version: v,
      layer: {
        kind: 'audience',
        id: v.id,
        label: label(p.name, v.version),
        version: v.version,
        rules: v.rules as RulesLayer,
      },
    };
  }
}
