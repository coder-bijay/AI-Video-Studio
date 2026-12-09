import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import {
  type ApproveRevision,
  approveRevisionSchema,
  idSchema,
  type RejectRevision,
  rejectRevisionSchema,
  revisionParamSchema,
} from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { ApprovalsService } from './approvals.service.js';

@Controller()
export class ApprovalsController {
  constructor(private readonly svc: ApprovalsService) {}

  @Post('videos/:id/revisions/:revision/approve')
  approve(
    @CurrentUser() auth: AuthContext,
    @Param('id', new ZodPipe(idSchema)) id: string,
    @Param('revision', new ZodPipe(revisionParamSchema)) revision: number,
    @Body(new ZodPipe(approveRevisionSchema)) dto: ApproveRevision,
  ) {
    return this.svc.approve(auth.userId, id, revision, dto, auth.userId);
  }

  @Post('videos/:id/revisions/:revision/reject')
  reject(
    @CurrentUser() auth: AuthContext,
    @Param('id', new ZodPipe(idSchema)) id: string,
    @Param('revision', new ZodPipe(revisionParamSchema)) revision: number,
    @Body(new ZodPipe(rejectRevisionSchema)) dto: RejectRevision,
  ) {
    return this.svc.reject(auth.userId, id, revision, dto, auth.userId);
  }

  @Get('videos/:id/approval')
  forVideo(@CurrentUser() auth: AuthContext, @Param('id', new ZodPipe(idSchema)) id: string) {
    return this.svc.forVideo(auth.userId, id);
  }

  /** Whether publishing this exact revision would be allowed right now, and if not, why. */
  @Get('videos/:id/revisions/:revision/publishability')
  publishability(
    @CurrentUser() auth: AuthContext,
    @Param('id', new ZodPipe(idSchema)) id: string,
    @Param('revision', new ZodPipe(revisionParamSchema)) revision: number,
  ) {
    return this.svc.publishability(auth.userId, id, revision);
  }

  @Get('content-items/:id/approvals')
  history(@CurrentUser() auth: AuthContext, @Param('id', new ZodPipe(idSchema)) id: string) {
    return this.svc.history(auth.userId, id);
  }
}
