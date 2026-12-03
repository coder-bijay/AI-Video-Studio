import { Body, Controller, Get, Patch } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { CurrentUser, Db, ZodPipe, type AuthUser } from '../common/common';
import { audit } from '../common/audit';

const ProfileSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  password: z.string().min(12).max(200).optional(),
});

@Controller('users')
export class UsersController {
  constructor(private readonly db: Db) {}

  @Get('me')
  me(@CurrentUser() u: AuthUser) {
    return this.db.client.user.findUnique({ where: { id: u.id }, select: { id: true, email: true, name: true, createdAt: true } });
  }

  @Patch('me')
  async update(@CurrentUser() u: AuthUser, @Body(new ZodPipe(ProfileSchema)) b: z.infer<typeof ProfileSchema>) {
    const user = await this.db.client.user.update({
      where: { id: u.id },
      data: { name: b.name, ...(b.password ? { passwordHash: await bcrypt.hash(b.password, 12) } : {}) },
      select: { id: true, email: true, name: true },
    });
    if (b.password) await audit(this.db.client, u.id, 'User', u.id, 'password_changed');
    return user;
  }
}
