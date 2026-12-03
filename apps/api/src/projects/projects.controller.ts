import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  type CreateProject,
  createProjectSchema,
  idSchema,
  type ListProjectsQuery,
  listProjectsQuerySchema,
  type UpdateProject,
  updateProjectSchema,
} from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { ProjectsService, toProjectView } from './projects.service.js';

const idPipe = new ZodPipe(idSchema);

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  list(
    @CurrentUser() auth: AuthContext,
    @Query(new ZodPipe(listProjectsQuerySchema)) q: ListProjectsQuery,
  ) {
    return this.projects.list(auth.userId, q);
  }

  @Post()
  async create(
    @CurrentUser() auth: AuthContext,
    @Body(new ZodPipe(createProjectSchema)) dto: CreateProject,
  ) {
    return toProjectView(await this.projects.create(auth.userId, dto));
  }

  @Get(':id')
  async get(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return toProjectView(await this.projects.get(auth.userId, id));
  }

  @Patch(':id')
  async update(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updateProjectSchema)) dto: UpdateProject,
  ) {
    return toProjectView(await this.projects.update(auth.userId, id, dto));
  }

  /** Soft delete: archives the project. Content and history are kept. */
  @Delete(':id')
  @HttpCode(200)
  async archive(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return toProjectView(await this.projects.archive(auth.userId, id));
  }

  @Post(':id/restore')
  @HttpCode(200)
  async restore(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return toProjectView(await this.projects.restore(auth.userId, id));
  }
}
