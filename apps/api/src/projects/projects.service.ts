import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient, Project } from '@uvs/database';
import type { Paginated } from '@uvs/shared-types';
import type { CreateProject, ListProjectsQuery, UpdateProject } from '@uvs/validation';
import { AudiencesService } from '../audiences/audiences.service.js';
import { AppError, conflict } from '../common/errors.js';
import { assertFound, ownedById } from '../common/owner-scope.js';
import { pageArgs, paginated } from '../common/pagination.js';
import { PRISMA } from '../infra/tokens.js';

export interface ProjectView {
  id: string;
  name: string;
  description: string;
  category: Project['category'];
  audienceProfileId: string | null;
  defaultLanguage: string;
  languages: string[];
  visualStyle: string;
  status: Project['status'];
  settings: Record<string, unknown>;
  contentItemCount: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

type ProjectWithCount = Project & { _count?: { contentItems: number } };

export const toProjectView = (p: ProjectWithCount): ProjectView => ({
  id: p.id,
  name: p.name,
  description: p.description,
  category: p.category,
  audienceProfileId: p.audienceProfileId,
  defaultLanguage: p.defaultLanguage,
  languages: p.languages,
  visualStyle: p.visualStyle,
  status: p.status,
  settings: (p.settings ?? {}) as Record<string, unknown>,
  contentItemCount: p._count?.contentItems ?? 0,
  archivedAt: p.archivedAt?.toISOString() ?? null,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
});

const withCount = { _count: { select: { contentItems: true } } } as const;

@Injectable()
export class ProjectsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audiences: AudiencesService,
  ) {}

  async list(ownerId: string, q: ListProjectsQuery): Promise<Paginated<ProjectView>> {
    const where: Prisma.ProjectWhereInput = {
      ownerId,
      status: q.status,
      ...(q.category ? { category: q.category } : {}),
      ...(q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.project.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        include: withCount,
        ...pageArgs(q),
      }),
      this.prisma.project.count({ where }),
    ]);
    return paginated(items.map(toProjectView), total, q);
  }

  async get(ownerId: string, id: string): Promise<ProjectWithCount> {
    return assertFound(
      await this.prisma.project.findFirst({ where: ownedById(id, ownerId), include: withCount }),
      'Project',
    );
  }

  /** A default logo watermark must be one of the owner's own ready images. */
  private async assertWatermark(ownerId: string, settings: CreateProject['settings'] | undefined) {
    const mark = settings?.watermark;
    if (mark?.kind !== 'LOGO') return;
    const logo = await this.prisma.asset.findFirst({
      where: { id: mark.assetId, ownerId, deletedAt: null, status: 'READY', kind: 'IMAGE' },
      select: { id: true },
    });
    if (!logo)
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Watermark: Choose one of your own ready images as the logo',
        [{ path: 'settings.watermark.assetId', message: 'Choose one of your own ready images' }],
      );
  }

  async create(ownerId: string, input: CreateProject): Promise<ProjectWithCount> {
    if (input.audienceProfileId)
      await this.audiences.assertSelectable(ownerId, input.audienceProfileId);
    await this.assertWatermark(ownerId, input.settings);
    return this.prisma.project.create({
      data: { ...input, settings: input.settings, ownerId },
      include: withCount,
    });
  }

  async update(ownerId: string, id: string, input: UpdateProject): Promise<ProjectWithCount> {
    const current = await this.get(ownerId, id);
    if (input.audienceProfileId && input.audienceProfileId !== current.audienceProfileId) {
      await this.audiences.assertSelectable(ownerId, input.audienceProfileId);
    }
    const languages = input.languages ?? current.languages;
    const defaultLanguage = input.defaultLanguage ?? current.defaultLanguage;
    if (!languages.includes(defaultLanguage)) {
      throw conflict(
        'DEFAULT_LANGUAGE_NOT_IN_LANGUAGES',
        'Default language must be one of the project languages',
      );
    }
    const { settings, ...rest } = input;
    await this.assertWatermark(ownerId, settings);
    return this.prisma.project.update({
      where: { id: current.id },
      data: { ...rest, ...(settings ? { settings: settings } : {}) },
      include: withCount,
    });
  }

  async archive(ownerId: string, id: string): Promise<ProjectWithCount> {
    const p = await this.get(ownerId, id);
    if (p.status === 'ARCHIVED') return p;
    return this.prisma.project.update({
      where: { id: p.id },
      data: { status: 'ARCHIVED', archivedAt: new Date() },
      include: withCount,
    });
  }

  async restore(ownerId: string, id: string): Promise<ProjectWithCount> {
    const p = await this.get(ownerId, id);
    if (p.status === 'ACTIVE') return p;
    return this.prisma.project.update({
      where: { id: p.id },
      data: { status: 'ACTIVE', archivedAt: null },
      include: withCount,
    });
  }

  /** For child resources: the project must exist, be owned, and accept new work. */
  async getActive(ownerId: string, id: string): Promise<Project> {
    const p = await this.get(ownerId, id);
    if (p.status !== 'ACTIVE')
      throw conflict('PROJECT_ARCHIVED', 'Project is archived. Restore it first.');
    return p;
  }
}
