import { Inject, Injectable } from '@nestjs/common';
import type { ContentItem, Prisma, PrismaClient } from '@uvs/database';
import type { Paginated } from '@uvs/shared-types';
import type {
  createContentItemSchema,
  listContentItemsQuerySchema,
  updateContentItemSchema,
  z,
} from '@uvs/validation';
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
  createdAt: string;
  updatedAt: string;
}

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
    return this.prisma.contentItem.update({ where: { id: item.id }, data: input });
  }
}
