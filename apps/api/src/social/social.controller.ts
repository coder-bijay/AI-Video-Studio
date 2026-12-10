import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import type { Platform } from '@uvs/shared-types';
import {
  idSchema,
  type OAuthCallback,
  oauthCallbackSchema,
  type SaveAppCredential,
  saveAppCredentialSchema,
  socialPlatformSchema,
  type UpdateProjectAccount,
  updateProjectAccountSchema,
} from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { UsersService } from '../users/users.service.js';
import { SocialService } from './social.service.js';

@Controller()
export class SocialController {
  constructor(
    private readonly svc: SocialService,
    private readonly users: UsersService,
  ) {}

  @Get('social-platforms')
  platforms() {
    return this.svc.platforms();
  }

  /** Admins: each platform's app keys as the app sees them (secrets are never returned). */
  @Get('social-app-credentials')
  async appCredentials(@CurrentUser() auth: AuthContext) {
    await this.users.assertAdmin(auth.userId);
    return this.svc.appCredentials();
  }

  @Put('social-app-credentials/:platform')
  async saveAppCredential(
    @CurrentUser() auth: AuthContext,
    @Param('platform', new ZodPipe(socialPlatformSchema)) platform: Platform,
    @Body(new ZodPipe(saveAppCredentialSchema)) body: SaveAppCredential,
  ) {
    await this.users.assertAdmin(auth.userId);
    return this.svc.saveAppCredential(auth.userId, platform, body);
  }

  @Delete('social-app-credentials/:platform')
  @HttpCode(204)
  async deleteAppCredential(
    @CurrentUser() auth: AuthContext,
    @Param('platform', new ZodPipe(socialPlatformSchema)) platform: Platform,
  ) {
    await this.users.assertAdmin(auth.userId);
    await this.svc.deleteAppCredential(auth.userId, platform);
  }

  /** Every project's accounts (overview). Connecting always happens from a project. */
  @Get('social-accounts')
  list(@CurrentUser() auth: AuthContext) {
    return this.svc.list(auth.userId);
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

  /** The accounts this project has connected; its videos can only be published to these. */
  @Get('projects/:projectId/social-accounts')
  projectAccounts(
    @CurrentUser() auth: AuthContext,
    @Param('projectId', new ZodPipe(idSchema)) projectId: string,
  ) {
    return this.svc.projectAccounts(auth.userId, projectId);
  }

  /** Starts connecting an account for this project. Returns the platform's consent URL. */
  @Post('projects/:projectId/social-accounts/:platform/connect')
  @HttpCode(200)
  connect(
    @CurrentUser() auth: AuthContext,
    @Param('projectId', new ZodPipe(idSchema)) projectId: string,
    @Param('platform', new ZodPipe(socialPlatformSchema)) platform: Platform,
  ) {
    return this.svc.connect(auth.userId, platform, projectId);
  }

  /** Changes whether one of the project's accounts is pre-selected when publishing. */
  @Patch('projects/:projectId/social-accounts/:id')
  setDefault(
    @CurrentUser() auth: AuthContext,
    @Param('projectId', new ZodPipe(idSchema)) projectId: string,
    @Param('id', new ZodPipe(idSchema)) id: string,
    @Body(new ZodPipe(updateProjectAccountSchema)) body: UpdateProjectAccount,
  ) {
    return this.svc.setDefault(auth.userId, projectId, id, body);
  }

  /** Disconnects one of the project's accounts. */
  @Delete('projects/:projectId/social-accounts/:id')
  @HttpCode(204)
  disconnectFromProject(
    @CurrentUser() auth: AuthContext,
    @Param('projectId', new ZodPipe(idSchema)) projectId: string,
    @Param('id', new ZodPipe(idSchema)) id: string,
  ) {
    return this.svc.disconnectFromProject(auth.userId, projectId, id);
  }
}
