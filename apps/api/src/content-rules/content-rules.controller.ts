import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  activateRuleSetSchema,
  createRuleSetSchema,
  createRuleSetVersionSchema,
  idSchema,
  updateRuleSetSchema,
  type z,
} from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { ContentRulesService, toRuleSetView } from './content-rules.service.js';

const idPipe = new ZodPipe(idSchema);

@Controller('content-rules')
export class ContentRulesController {
  constructor(private readonly rules: ContentRulesService) {}

  @Get()
  list(@CurrentUser() auth: AuthContext) {
    return this.rules.list(auth.userId);
  }

  @Post()
  async create(
    @CurrentUser() auth: AuthContext,
    @Body(new ZodPipe(createRuleSetSchema)) dto: z.output<typeof createRuleSetSchema>,
  ) {
    return toRuleSetView(await this.rules.create(auth.userId, dto));
  }

  @Get(':id')
  async get(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return toRuleSetView(await this.rules.get(auth.userId, id));
  }

  @Patch(':id')
  async update(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updateRuleSetSchema)) dto: z.output<typeof updateRuleSetSchema>,
  ) {
    return toRuleSetView(await this.rules.update(auth.userId, id, dto));
  }

  @Post(':id/versions')
  async addVersion(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(createRuleSetVersionSchema)) dto: z.output<typeof createRuleSetVersionSchema>,
  ) {
    return toRuleSetView(await this.rules.addVersion(auth.userId, id, dto));
  }

  @Post(':id/activate')
  @HttpCode(200)
  async activate(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(activateRuleSetSchema)) dto: z.output<typeof activateRuleSetSchema>,
  ) {
    return toRuleSetView(await this.rules.activate(auth.userId, id, dto.version));
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  async deactivate(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return toRuleSetView(await this.rules.deactivate(auth.userId, id));
  }
}
