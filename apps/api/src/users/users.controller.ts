import { Body, Controller, Patch } from '@nestjs/common';
import { z } from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { UsersService } from './users.service.js';

const updateProfileSchema = z.object({ displayName: z.string().trim().min(1).max(100) });

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Patch('me')
  async updateMe(
    @CurrentUser() auth: AuthContext,
    @Body(new ZodPipe(updateProfileSchema)) dto: z.infer<typeof updateProfileSchema>,
  ) {
    return { user: await this.users.toProfile(await this.users.updateProfile(auth.userId, dto)) };
  }
}
