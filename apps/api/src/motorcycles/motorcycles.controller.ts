import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import {
  createMotorcycleSchema,
  idSchema,
  linkMotorcycleSchema,
  upsertSpecificationSchema,
  type z,
} from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { MotorcyclesService } from './motorcycles.service.js';

const idPipe = new ZodPipe(idSchema);

@Controller()
export class MotorcyclesController {
  constructor(private readonly motorcycles: MotorcyclesService) {}

  @Get('motorcycles')
  list(@CurrentUser() auth: AuthContext) {
    return this.motorcycles.list(auth.userId);
  }

  @Post('motorcycles')
  create(
    @CurrentUser() auth: AuthContext,
    @Body(new ZodPipe(createMotorcycleSchema)) dto: z.output<typeof createMotorcycleSchema>,
  ) {
    return this.motorcycles.create(auth.userId, dto);
  }

  @Get('motorcycles/:id')
  get(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.motorcycles.get(auth.userId, id);
  }

  @Put('motorcycles/:id/specifications')
  upsertSpec(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(upsertSpecificationSchema)) dto: z.output<typeof upsertSpecificationSchema>,
  ) {
    return this.motorcycles.upsertSpecification(auth.userId, id, dto);
  }

  @Get('content-items/:id/motorcycles')
  forContentItem(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.motorcycles.forContentItem(auth.userId, id);
  }

  @Post('content-items/:id/motorcycles')
  link(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(linkMotorcycleSchema)) dto: z.output<typeof linkMotorcycleSchema>,
  ) {
    return this.motorcycles.linkToContentItem(auth.userId, id, dto);
  }
}
