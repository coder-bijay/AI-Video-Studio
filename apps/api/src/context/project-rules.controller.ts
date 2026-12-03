import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import {
  createContextSnapshotSchema,
  idSchema,
  putProjectOverrideSchema,
  type z,
} from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { ProjectRulesService } from './project-rules.service.js';

const idPipe = new ZodPipe(idSchema);

@Controller()
export class ProjectRulesController {
  constructor(private readonly svc: ProjectRulesService) {}

  @Get('projects/:id/rule-override')
  getOverride(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.getOverride(auth.userId, id);
  }

  @Put('projects/:id/rule-override')
  putOverride(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(putProjectOverrideSchema)) dto: z.output<typeof putProjectOverrideSchema>,
  ) {
    return this.svc.putOverride(auth.userId, id, dto);
  }

  @Get('projects/:id/resolved-context')
  resolve(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.resolve(auth.userId, id);
  }

  @Post('projects/:id/context-snapshots')
  snapshot(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(createContextSnapshotSchema))
    dto: z.output<typeof createContextSnapshotSchema>,
  ) {
    return this.svc.snapshot(auth.userId, id, dto);
  }

  @Get('context-snapshots/:id')
  getSnapshot(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.getSnapshot(auth.userId, id);
  }
}
