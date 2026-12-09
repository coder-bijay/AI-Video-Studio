import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { ContentItem, Prisma, PrismaClient } from '@uvs/database';
import type { Paginated } from '@uvs/shared-types';
import {
  briefIssues,
  readableIssues,
  type createContentItemSchema,
  type listContentItemsQuerySchema,
  type updateContentItemSchema,
  type VideoBrief,
  videoBriefSchema,
  type z,
} from '@uvs/validation';
import { AppError } from '../common/errors.js';
import { assertFound, ownedById } from '../common/owner-scope.js';
import { pageArgs, paginated } from '../common/pagination.js';
import { PRISMA } from '../infra/tokens.js';
import { ProjectsService } from '../projects/projects.service.js';

export interface ContentItemView {
  id: string;
  projectId: string;
  title: string;
  prompt: string;
  topic: string | null;
  contentType: ContentItem['contentType'];
  category: ContentItem['category'];
  riskLevel: ContentItem['riskLevel'];
  languages: string[];
  status: ContentItem['status'];
  mode: ContentItem['mode'];
  brief: VideoBrief;
  /** Facts are checked against sources before the script. */
  factCheck: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Stored briefs are re-read through the schema, so old rows get today's defaults. */
export const readBrief = (raw: unknown): VideoBrief => {
  const parsed = videoBriefSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : videoBriefSchema.parse({});
};

export const toContentItemView = (c: ContentItem): ContentItemView => ({
  id: c.id,
  projectId: c.projectId,
  title: c.title,
  prompt: c.prompt,
  topic: c.topic,
  contentType: c.contentType,
  category: c.category,
  riskLevel: c.riskLevel,
  languages: c.languages,
  status: c.status,
  mode: c.mode,
  brief: readBrief(c.brief),
  factCheck: c.factCheck,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

@Injectable()
export class ContentItemsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly projects: ProjectsService,
  ) {}

  async list(
    ownerId: string,
    projectId: string,
    q: z.output<typeof listContentItemsQuerySchema>,
  ): Promise<Paginated<ContentItemView>> {
    await this.projects.get(ownerId, projectId);
    const where: Prisma.ContentItemWhereInput = {
      ownerId,
      projectId,
      ...(q.status ? { status: q.status } : {}),
      ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.contentItem.findMany({ where, orderBy: { updatedAt: 'desc' }, ...pageArgs(q) }),
      this.prisma.contentItem.count({ where }),
    ]);
    return paginated(items.map(toContentItemView), total, q);
  }

  async create(
    ownerId: string,
    projectId: string,
    input: z.output<typeof createContentItemSchema>,
  ): Promise<ContentItem> {
    const project = await this.projects.getActive(ownerId, projectId);
    const created = await this.prisma.contentItem.create({
      data: {
        ownerId,
        projectId: project.id,
        title: input.title,
        prompt: input.prompt,
        topic: input.topic ?? null,
        languages: input.languages ?? project.languages,
        category: input.category ?? project.category,
        mode: input.mode,
        factCheck: input.factCheck,
        brief: await this.checkedBrief(ownerId, input.brief),
      },
    });
    await this.prisma.project.update({
      where: { id: project.id },
      data: { updatedAt: new Date() },
    });
    return created;
  }

  async get(ownerId: string, id: string): Promise<ContentItem> {
    return assertFound(
      await this.prisma.contentItem.findFirst({ where: ownedById(id, ownerId) }),
      'Content item',
    );
  }

  async update(
    ownerId: string,
    id: string,
    input: z.output<typeof updateContentItemSchema>,
  ): Promise<ContentItem> {
    const item = await this.get(ownerId, id);
    await this.projects.getActive(ownerId, item.projectId);
    const { brief: newBrief, ...rest } = input;
    const mode = input.mode ?? item.mode;
    const brief = newBrief ?? readBrief(item.brief);
    if (input.mode !== undefined || newBrief !== undefined) {
      const issues = briefIssues(mode, brief);
      if (issues.length) {
        const details = issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          readableIssues(details),
          details,
        );
      }
    }
    return this.prisma.contentItem.update({
      where: { id: item.id },
      data: {
        ...rest,
        ...(newBrief !== undefined ? { brief: await this.checkedBrief(ownerId, newBrief) } : {}),
      },
    });
  }

  /** The brief's assets must be the owner's own, uploaded or generated, images or clips. */
  private async checkedBrief(ownerId: string, brief: VideoBrief): Promise<VideoBrief> {
    const refId = brief.reference.assetId;
    if (refId) {
      const ref = await this.prisma.asset.findFirst({
        where: { id: refId, ownerId, deletedAt: null, status: 'READY', kind: 'VIDEO' },
        select: { id: true },
      });
      if (!ref)
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'Reference: Choose one of your uploaded videos',
          [{ path: 'brief.reference.assetId', message: 'Choose one of your uploaded videos' }],
        );
    }
    if (!brief.assetIds.length) return brief;
    const found = await this.prisma.asset.findMany({
      where: {
        id: { in: brief.assetIds },
        ownerId,
        deletedAt: null,
        status: 'READY',
        kind: { in: ['IMAGE', 'VIDEO'] },
      },
      select: { id: true },
    });
    if (found.length !== brief.assetIds.length)
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Assets: Choose ready images or clips from your library',
        [{ path: 'brief.assetIds', message: 'Choose ready images or clips from your library' }],
      );
    return brief;
  }
}
