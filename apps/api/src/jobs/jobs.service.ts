import { Inject, Injectable } from '@nestjs/common';
import type { GenerationJob, JobStatus, PrismaClient } from '@uvs/database';
import type { Paginated } from '@uvs/shared-types';
import type { PaginationQuery } from '@uvs/validation';
import { conflict } from '../common/errors.js';
import { assertFound, ownedBy, ownedById } from '../common/owner-scope.js';
import { PRISMA } from '../infra/tokens.js';

const CANCELLABLE: JobStatus[] = ['QUEUED', 'RUNNING'];

export interface JobView {
  id: string;
  type: string;
  entityType: string;
  entityId: string;
  status: JobStatus;
  progress: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export const toJobView = (j: GenerationJob): JobView => ({
  id: j.id,
  type: j.type,
  entityType: j.entityType,
  entityId: j.entityId,
  status: j.status,
  progress: j.progress,
  error: j.error,
  createdAt: j.createdAt.toISOString(),
  updatedAt: j.updatedAt.toISOString(),
});

@Injectable()
export class JobsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  create(
    ownerId: string,
    input: { type: string; entityType: string; entityId: string; correlationId: string },
  ): Promise<GenerationJob> {
    return this.prisma.generationJob.create({ data: { ...input, ownerId } });
  }

  async list(ownerId: string, q: PaginationQuery): Promise<Paginated<JobView>> {
    const where = ownedBy(ownerId);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.generationJob.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.generationJob.count({ where }),
    ]);
    return { items: items.map(toJobView), total, page: q.page, pageSize: q.pageSize };
  }

  async get(ownerId: string, id: string): Promise<GenerationJob> {
    return assertFound(
      await this.prisma.generationJob.findFirst({ where: ownedById(id, ownerId) }),
      'Job',
    );
  }

  async cancel(ownerId: string, id: string): Promise<GenerationJob> {
    const job = await this.get(ownerId, id);
    const r = await this.prisma.generationJob.updateMany({
      where: { ...ownedById(id, ownerId), status: { in: CANCELLABLE } },
      data: { status: 'CANCELLED', finishedAt: new Date() },
    });
    if (r.count === 0) throw conflict('JOB_NOT_CANCELLABLE', `Job is already ${job.status}`);
    return this.get(ownerId, id);
  }
}
