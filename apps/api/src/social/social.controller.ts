import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import type { Platform } from '@uvs/shared-types';
import {
  type ConnectSocial,
  connectSocialSchema,
  idSchema,
  type LinkProjectAccount,
  linkProjectAccountSchema,
  type OAuthCallback,
  oauthCallbackSchema,
  socialPlatformSchema,
} from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { SocialService } from './social.service.js';

@Controller()
export class SocialController {
  constructor(private readonly svc: SocialService) {}

  @Get('social-platforms')
  platforms() {
    return this.svc.platforms();
  }

  @Get('social-accounts')
  list(@CurrentUser() auth: AuthContext) {
    return this.svc.list(auth.userId);
  }

  /** Returns the platform's consent URL; the browser goes there next. */
  @Post('social-accounts/:platform/connect')
  @HttpCode(200)
  connect(
    @CurrentUser() auth: AuthContext,
    @Param('platform', new ZodPipe(socialPlatformSchema)) platform: Platform,
    @Body(new ZodPipe(connectSocialSchema)) body: ConnectSocial,
  ) {
    return this.svc.connect(auth.userId, platform, body.projectId);
  }

  /** Called by our callback page with what the platform sent back (state is checked here). */
  @Post('social-accounts/:platform/callback')
  callback(
    @CurrentUser() auth: AuthContext,
    @Param('platform', new ZodPipe(socialPlatformSchema)) platform: Platform,
    @Body(new ZodPipe(oauthCallbackSchema)) body: OAuthCallback,
  ) {
    return this.svc.callback(auth.userId, platform, body);
  }

  @Post('social-accounts/:id/check')
  @HttpCode(200)
  check(@CurrentUser() auth: AuthContext, @Param('id', new ZodPipe(idSchema)) id: string) {
    return this.svc.check(auth.userId, id);
  }

  @Delete('social-accounts/:id')
  @HttpCode(204)
  disconnect(@CurrentUser() auth: AuthContext, @Param('id', new ZodPipe(idSchema)) id: string) {
    return this.svc.disconnect(auth.userId, id);
  }

  /** The channels this project posts to (Phase 19). */
  @Get('projects/:projectId/social-accounts')
  projectAccounts(
    @CurrentUser() auth: AuthContext,
    @Param('projectId', new ZodPipe(idSchema)) projectId: string,
  ) {
    return this.svc.projectAccounts(auth.userId, projectId);
  }

  @Put('projects/:projectId/social-accounts/:id')
  link(
    @CurrentUser() auth: AuthContext,
    @Param('projectId', new ZodPipe(idSchema)) projectId: string,
    @Param('id', new ZodPipe(idSchema)) id: string,
    @Body(new ZodPipe(linkProjectAccountSchema)) body: LinkProjectAccount,
  ) {
    return this.svc.link(auth.userId, projectId, id, body);
  }

  @Delete('projects/:projectId/social-accounts/:id')
  @HttpCode(204)
  unlink(
    @CurrentUser() auth: AuthContext,
    @Param('projectId', new ZodPipe(idSchema)) projectId: string,
    @Param('id', new ZodPipe(idSchema)) id: string,
  ) {
    return this.svc.unlink(auth.userId, projectId, id);
  }
}
