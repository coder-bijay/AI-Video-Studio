import { Body, Controller, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import {
  type AddClaim,
  addClaimSchema,
  idSchema,
  type ReviewClaim,
  reviewClaimSchema,
  type UpdateClaim,
  updateClaimSchema,
} from '@uvs/validation';
import type { Request } from 'express';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { VerificationGateService } from './verification-gate.service.js';
import { VerificationService } from './verification.service.js';

const idPipe = new ZodPipe(idSchema);

@Controller()
export class VerificationController {
  constructor(
    private readonly svc: VerificationService,
    private readonly gate: VerificationGateService,
  ) {}

  /** 202: claims are extracted and evaluated by the verification worker. */
  @Post('research-reports/:id/verify')
  @HttpCode(202)
  verify(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string, @Req() req: Request) {
    return this.svc.start(auth.userId, id, req.requestId);
  }

  @Get('research-reports/:id/claims')
  claims(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.listClaims(auth.userId, id);
  }

  @Post('research-reports/:id/claims')
  addClaim(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(addClaimSchema)) dto: AddClaim,
  ) {
    return this.svc.addClaim(auth.userId, id, dto);
  }

  @Patch('claims/:id')
  update(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updateClaimSchema)) dto: UpdateClaim,
  ) {
    return this.svc.updateClaim(auth.userId, id, dto, auth.userId);
  }

  @Post('claims/:id/review')
  @HttpCode(200)
  review(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(reviewClaimSchema)) dto: ReviewClaim,
  ) {
    return this.svc.review(auth.userId, id, dto, auth.userId);
  }

  @Get('claims/:id/reviews')
  reviews(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.reviews(auth.userId, id);
  }

  @Post('research-reports/:id/finalize')
  finalize(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.finalize(auth.userId, id);
  }

  @Get('verification-snapshots/:id')
  snapshot(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.getSnapshot(auth.userId, id);
  }

  @Get('content-items/:id/verification-gate')
  gateStatus(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.gate.check(auth.userId, id);
  }
}
