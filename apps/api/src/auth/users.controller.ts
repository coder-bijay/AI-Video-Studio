import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Patch, Res } from '@nestjs/common';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { CurrentUser, Db, logger, Queues, ZodPipe, type AuthUser } from '../common/common';
import { audit } from '../common/audit';
import { clearAuthCookies } from './auth.controller';

const ProfileSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  password: z.string().min(12).max(200).optional(),
});

/** Re-authentication plus a typed phrase, so a stolen session or a stray click cannot erase an account. */
export const DeleteAccountSchema = z.object({
  password: z.string().min(1).max(200),
  confirm: z.literal('DELETE MY ACCOUNT'),
});

@Controller('users')
export class UsersController {
  constructor(
    private readonly db: Db,
    private readonly queues: Queues,
  ) {}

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

  /**
   * Phase 14 — account deletion. Signs the account out everywhere and blocks login at once;
   * the maintenance worker then erases objects and rows (202 + job id, spec §13).
   */
  @Delete('me')
  @HttpCode(202)
  async remove(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(DeleteAccountSchema)) b: z.infer<typeof DeleteAccountSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = await this.db.client.user.findUnique({ where: { id: u.id }, select: { passwordHash: true, deletionRequestedAt: true } });
    if (!user || !(await bcrypt.compare(b.password, user.passwordHash))) throw new ForbiddenException('Password is incorrect');
    const now = new Date();
    await this.db.client.$transaction([
      this.db.client.user.update({ where: { id: u.id }, data: { deletionRequestedAt: user.deletionRequestedAt ?? now } }),
      this.db.client.session.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: now, revokedReason: 'account_deleted' } }),
    ]);
    await audit(this.db.client, u.id, 'User', u.id, 'deletion_requested');
    const correlationId = randomUUID();
    const job = await this.queues.client.enqueueAccountDeletion({ schemaVersion: 1, correlationId, userId: u.id });
    logger.info('account deletion requested', { userId: u.id, correlationId });
    clearAuthCookies(res);
    return { jobId: job.id, status: 'queued' };
  }
}
