import { Body, Controller, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import {
  type EditScriptVersion,
  editScriptVersionSchema,
  type GenerateScripts,
  generateScriptsSchema,
  idSchema,
} from '@uvs/validation';
import type { Request } from 'express';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { ScriptsService } from './scripts.service.js';

const idPipe = new ZodPipe(idSchema);

@Controller()
export class ScriptsController {
  constructor(private readonly svc: ScriptsService) {}

  /** 202. Blocked with 422 VERIFICATION_GATE_BLOCKED unless verification allows it. */
  @Post('content-items/:id/scripts/generate')
  @HttpCode(202)
  generate(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(generateScriptsSchema)) dto: GenerateScripts,
    @Req() req: Request,
  ) {
    return this.svc.generate(auth.userId, id, dto, req.requestId);
  }

  @Get('content-items/:id/scripts')
  list(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.list(auth.userId, id);
  }

  @Get('scripts/:id/versions')
  versions(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.versions(auth.userId, id);
  }

  @Get('script-versions/:id')
  version(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.getVersion(auth.userId, id);
  }

  /** Stores the edit as a new version (201); the original is never changed. */
  @Patch('script-versions/:id')
  @HttpCode(201)
  edit(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(editScriptVersionSchema)) dto: EditScriptVersion,
  ) {
    return this.svc.edit(auth.userId, id, dto, auth.userId);
  }
}
