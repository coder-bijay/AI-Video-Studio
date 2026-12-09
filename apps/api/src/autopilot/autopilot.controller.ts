import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { idSchema } from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { AutopilotService } from './autopilot.service.js';

const idPipe = new ZodPipe(idSchema);

@Controller('content-items/:id/autopilot')
export class AutopilotController {
  constructor(private readonly svc: AutopilotService) {}

  @Get()
  status(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.status(auth.userId, id);
  }

  /** Take the next step now instead of waiting for the next sweep. */
  @Post('advance')
  @HttpCode(200)
  advance(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.advance(auth.userId, id);
  }
}
