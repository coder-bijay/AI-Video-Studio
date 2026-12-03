import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { idSchema, type PaginationQuery, paginationQuerySchema } from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { JobsService, toJobView } from './jobs.service.js';

@Controller('jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Get()
  list(
    @CurrentUser() auth: AuthContext,
    @Query(new ZodPipe(paginationQuerySchema)) q: PaginationQuery,
  ) {
    return this.jobs.list(auth.userId, q);
  }

  @Get(':id')
  async get(@CurrentUser() auth: AuthContext, @Param('id', new ZodPipe(idSchema)) id: string) {
    return toJobView(await this.jobs.get(auth.userId, id));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@CurrentUser() auth: AuthContext, @Param('id', new ZodPipe(idSchema)) id: string) {
    return toJobView(await this.jobs.cancel(auth.userId, id));
  }
}
