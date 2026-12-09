import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  createAudienceProfileSchema,
  createAudienceVersionSchema,
  idSchema,
  z,
} from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { AudiencesService, toAudienceView } from './audiences.service.js';

const idPipe = new ZodPipe(idSchema);
const listQuery = z.object({ includeArchived: z.enum(['true', 'false']).default('false') });

@Controller('audience-profiles')
export class AudiencesController {
  constructor(private readonly audiences: AudiencesService) {}

  @Get()
  list(
    @CurrentUser() auth: AuthContext,
    @Query(new ZodPipe(listQuery)) q: z.output<typeof listQuery>,
  ) {
    return this.audiences.list(auth.userId, q.includeArchived === 'true');
  }

  @Post()
  async create(
    @CurrentUser() auth: AuthContext,
    @Body(new ZodPipe(createAudienceProfileSchema))
    dto: z.output<typeof createAudienceProfileSchema>,
  ) {
    return toAudienceView(await this.audiences.create(auth.userId, dto));
  }

  @Get(':id')
  async get(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return toAudienceView(await this.audiences.get(auth.userId, id));
  }

  @Post(':id/versions')
  async addVersion(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(createAudienceVersionSchema))
    dto: z.output<typeof createAudienceVersionSchema>,
  ) {
    return toAudienceView(await this.audiences.addVersion(auth.userId, id, dto));
  }

  @Delete(':id')
  @HttpCode(200)
  async archive(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return toAudienceView(await this.audiences.setArchived(auth.userId, id, true));
  }

  @Post(':id/restore')
  @HttpCode(200)
  async restore(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return toAudienceView(await this.audiences.setArchived(auth.userId, id, false));
  }
}
