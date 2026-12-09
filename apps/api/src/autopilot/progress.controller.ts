import { Controller, Get, Param } from '@nestjs/common';
import { idSchema } from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { ProgressService } from './progress.service.js';

@Controller('content-items/:id/progress')
export class ProgressController {
  constructor(private readonly svc: ProgressService) {}

  /** Each step from research to publishing, with its state (owner-scoped; 404 otherwise). */
  @Get()
  get(@CurrentUser() auth: AuthContext, @Param('id', new ZodPipe(idSchema)) id: string) {
    return this.svc.get(auth.userId, id);
  }
}
