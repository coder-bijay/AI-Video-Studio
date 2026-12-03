import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  createContentItemSchema,
  idSchema,
  listContentItemsQuerySchema,
  updateContentItemSchema,
  type z,
} from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { ContentItemsService, toContentItemView } from './content-items.service.js';

const idPipe = new ZodPipe(idSchema);

@Controller()
export class ContentItemsController {
  constructor(private readonly items: ContentItemsService) {}

  @Get('projects/:projectId/content-items')
  list(
    @CurrentUser() auth: AuthContext,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodPipe(listContentItemsQuerySchema))
    q: z.output<typeof listContentItemsQuerySchema>,
  ) {
    return this.items.list(auth.userId, projectId, q);
  }

  @Post('projects/:projectId/content-items')
  async create(
    @CurrentUser() auth: AuthContext,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodPipe(createContentItemSchema)) dto: z.output<typeof createContentItemSchema>,
  ) {
    return toContentItemView(await this.items.create(auth.userId, projectId, dto));
  }

  @Get('content-items/:id')
  async get(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return toContentItemView(await this.items.get(auth.userId, id));
  }

  @Patch('content-items/:id')
  async update(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updateContentItemSchema)) dto: z.output<typeof updateContentItemSchema>,
  ) {
    return toContentItemView(await this.items.update(auth.userId, id, dto));
  }
}
