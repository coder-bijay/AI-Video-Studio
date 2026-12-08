import { Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import {
  idSchema,
  type SourceActionInput,
  sourceActionSchema,
  type StartResearch,
  startResearchSchema,
} from '@uvs/validation';
import type { Request } from 'express';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { ResearchService } from './research.service.js';

const idPipe = new ZodPipe(idSchema);

@Controller()
export class ResearchController {
  constructor(private readonly svc: ResearchService) {}

  /** 202: sources are retrieved by the content worker; follow `job` for progress. */
  @Post('content-items/:id/research')
  @HttpCode(202)
  start(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(startResearchSchema)) dto: StartResearch,
    @Req() req: Request,
  ) {
    return this.svc.start(auth.userId, id, dto, req.requestId);
  }

  @Get('content-items/:id/research-reports')
  list(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.list(auth.userId, id);
  }

  @Get('research-reports/:id')
  get(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.get(auth.userId, id);
  }

  @Post('research-reports/:id/snapshots')
  snapshot(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.createSnapshot(auth.userId, id);
  }

  @Get('research-snapshots/:id')
  getSnapshot(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.getSnapshot(auth.userId, id);
  }

  @Post('sources/:id/actions')
  @HttpCode(200)
  act(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(sourceActionSchema)) dto: SourceActionInput,
  ) {
    return this.svc.act(auth.userId, id, dto);
  }

  @Get('sources/:id/audit')
  audit(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.audit(auth.userId, id);
  }
}
