import { Body, Controller, Get, Patch } from '@nestjs/common';
import { PLATFORM_POLICY_VERSION, PLATFORM_RULES } from '@uvs/verification-core';
import { updateWorkspaceSettingsSchema, type z } from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { SettingsService } from './settings.service.js';

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('global')
  get(@CurrentUser() auth: AuthContext) {
    return this.settings.get(auth.userId);
  }

  @Patch('global')
  update(
    @CurrentUser() auth: AuthContext,
    @Body(new ZodPipe(updateWorkspaceSettingsSchema))
    dto: z.output<typeof updateWorkspaceSettingsSchema>,
  ) {
    return this.settings.update(auth.userId, dto);
  }

  /** Read-only platform baseline every project inherits and cannot weaken. */
  @Get('platform-policy')
  platform() {
    return { version: PLATFORM_POLICY_VERSION, rules: PLATFORM_RULES };
  }
}
