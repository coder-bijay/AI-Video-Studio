import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@uvs/database';
import type {
  createMotorcycleSchema,
  linkMotorcycleSchema,
  upsertSpecificationSchema,
  z,
} from '@uvs/validation';
import { ContentItemsService } from '../content-items/content-items.service.js';
import { conflict } from '../common/errors.js';
import { assertFound, ownedById } from '../common/owner-scope.js';
import { PRISMA } from '../infra/tokens.js';
import { ProjectsService } from '../projects/projects.service.js';

const withSpecs = {
  specifications: { orderBy: { key: 'asc' } },
} satisfies Prisma.MotorcycleInclude;

/** Optional motorcycle extension. Nothing in the generic project/content flow depends on it. */
@Injectable()
export class MotorcyclesService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly projects: ProjectsService,
    private readonly contentItems: ContentItemsService,
  ) {}

  list(ownerId: string) {
    return this.prisma.motorcycle.findMany({
      where: { ownerId },
      include: withSpecs,
      orderBy: [{ make: 'asc' }, { model: 'asc' }, { year: 'desc' }],
    });
  }

  async get(ownerId: string, id: string) {
    return assertFound(
      await this.prisma.motorcycle.findFirst({ where: ownedById(id, ownerId), include: withSpecs }),
      'Motorcycle',
    );
  }

  async create(ownerId: string, input: z.output<typeof createMotorcycleSchema>) {
    if (input.projectId) await this.projects.get(ownerId, input.projectId);
    try {
      return await this.prisma.motorcycle.create({
        data: { ...input, ownerId },
        include: withSpecs,
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw conflict('MOTORCYCLE_EXISTS', 'This motorcycle already exists');
      }
      throw e;
    }
  }

  async upsertSpecification(
    ownerId: string,
    motorcycleId: string,
    input: z.output<typeof upsertSpecificationSchema>,
  ) {
    const m = await this.get(ownerId, motorcycleId);
    await this.prisma.motorcycleSpecification.upsert({
      where: { motorcycleId_key: { motorcycleId: m.id, key: input.key } },
      create: { ...input, motorcycleId: m.id },
      update: { value: input.value, unit: input.unit, sourceUrl: input.sourceUrl },
    });
    return this.get(ownerId, m.id);
  }

  async linkToContentItem(
    ownerId: string,
    contentItemId: string,
    input: z.output<typeof linkMotorcycleSchema>,
  ) {
    const item = await this.contentItems.get(ownerId, contentItemId);
    const m = await this.get(ownerId, input.motorcycleId);
    await this.prisma.contentItemMotorcycle.upsert({
      where: { contentItemId_motorcycleId: { contentItemId: item.id, motorcycleId: m.id } },
      create: { contentItemId: item.id, motorcycleId: m.id },
      update: {},
    });
    return this.forContentItem(ownerId, item.id);
  }

  async forContentItem(ownerId: string, contentItemId: string) {
    const item = await this.contentItems.get(ownerId, contentItemId);
    const links = await this.prisma.contentItemMotorcycle.findMany({
      where: { contentItemId: item.id, motorcycle: { ownerId } },
      include: { motorcycle: { include: withSpecs } },
    });
    return links.map((l) => l.motorcycle);
  }
}
