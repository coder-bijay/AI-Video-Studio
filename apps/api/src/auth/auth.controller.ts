import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config, CurrentUser, Db, logger, Public, ZodPipe, type AuthUser } from '../common/common';
import { ACCESS_TTL_SEC, SessionStore } from './sessions';

const LoginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });

const cookieOpts = {
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: config.NODE_ENV === 'production',
  path: '/',
};
const refreshCookieOpts = { ...cookieOpts, path: '/api/v1/auth' };

@Controller('auth')
export class AuthController {
  private readonly sessions: SessionStore;
  constructor(private readonly db: Db) {
    this.sessions = new SessionStore(db.client, config.JWT_REFRESH_SECRET);
  }

  private setAccess(res: Response, user: { id: string; email: string }, sessionId: string) {
    const access = jwt.sign({ sub: user.id, email: user.email, sid: sessionId }, config.JWT_ACCESS_SECRET, { expiresIn: ACCESS_TTL_SEC });
    res.cookie('avs_access', access, { ...cookieOpts, maxAge: ACCESS_TTL_SEC * 1000 });
  }

  private setRefresh(res: Response, token: string, expiresAt: Date) {
    res.cookie('avs_refresh', token, { ...refreshCookieOpts, expires: expiresAt });
  }

  private clear(res: Response) {
    clearAuthCookies(res);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(LoginSchema)) body: z.infer<typeof LoginSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.db.client.user.findUnique({ where: { email: body.email } });
    // An account being erased cannot sign in again (same message, so it reveals nothing).
    if (!user || user.deletionRequestedAt || !(await bcrypt.compare(body.password, user.passwordHash))) throw new UnauthorizedException('Invalid credentials');
    const { session, refreshToken } = await this.sessions.create(user.id, req.get('user-agent'));
    this.setAccess(res, user, session.id);
    this.setRefresh(res, refreshToken, session.expiresAt);
    return { id: user.id, email: user.email, name: user.name };
  }

  /**
   * Rotates the refresh token (single use). A concurrent refresh with the just-replaced token
   * gets a new access token only, and keeps the cookie the winning request set.
   */
  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const outcome = await this.sessions.refresh(req.cookies?.['avs_refresh'] as string | undefined);
    if (outcome.kind === 'rejected') {
      if (outcome.reason === 'reuse')
        logger.warn('refresh token reuse: session revoked', { sessionPrefix: SessionStore.parse(req.cookies?.['avs_refresh'])?.sessionId.slice(0, 8) });
      this.clear(res);
      throw new UnauthorizedException(outcome.reason === 'expired' ? 'Session expired' : undefined);
    }
    const user = await this.db.client.user.findUnique({ where: { id: outcome.session.userId }, select: { id: true, email: true } });
    if (!user) {
      this.clear(res);
      throw new UnauthorizedException();
    }
    this.setAccess(res, user, outcome.session.id);
    if (outcome.kind === 'rotated') this.setRefresh(res, outcome.refreshToken, outcome.session.expiresAt);
    return { ok: true };
  }

  /** Revokes the session server-side, using whichever credential the browser still holds. */
  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const revoked = await this.sessions.revokeByToken(req.cookies?.['avs_refresh'] as string | undefined, 'logout');
    if (!revoked) {
      const access = req.cookies?.['avs_access'] as string | undefined;
      try {
        const p = access ? (jwt.verify(access, config.JWT_ACCESS_SECRET) as { sid?: string }) : null;
        if (p?.sid) await this.sessions.revoke(p.sid, 'logout');
      } catch {
        // Expired or invalid access token: nothing to revoke with it.
      }
    }
    this.clear(res);
    return { ok: true };
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.db.client.user.findUnique({ where: { id: user.id }, select: { id: true, email: true, name: true } });
  }
}

export function clearAuthCookies(res: Response) {
  res.clearCookie('avs_access', cookieOpts);
  res.clearCookie('avs_refresh', refreshCookieOpts);
}
