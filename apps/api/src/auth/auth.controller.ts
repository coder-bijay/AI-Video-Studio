import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config, CurrentUser, Db, Public, ZodPipe, type AuthUser } from '../common/common';

const LoginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });

const cookieOpts = {
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: config.NODE_ENV === 'production',
  path: '/',
};

@Controller('auth')
export class AuthController {
  constructor(private readonly db: Db) {}

  private issue(res: Response, user: { id: string; email: string }) {
    const access = jwt.sign({ sub: user.id, email: user.email }, config.JWT_ACCESS_SECRET, { expiresIn: '15m' });
    const refresh = jwt.sign({ sub: user.id, email: user.email }, config.JWT_REFRESH_SECRET, { expiresIn: '7d' });
    res.cookie('avs_access', access, { ...cookieOpts, maxAge: 15 * 60_000 });
    res.cookie('avs_refresh', refresh, { ...cookieOpts, path: '/api/v1/auth', maxAge: 7 * 86_400_000 });
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(LoginSchema)) body: z.infer<typeof LoginSchema>, @Res({ passthrough: true }) res: Response) {
    const user = await this.db.client.user.findUnique({ where: { email: body.email } });
    if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) throw new UnauthorizedException('Invalid credentials');
    this.issue(res, user);
    return { id: user.id, email: user.email, name: user.name };
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = req.cookies?.['avs_refresh'] as string | undefined;
    if (!token) throw new UnauthorizedException();
    try {
      const p = jwt.verify(token, config.JWT_REFRESH_SECRET) as { sub: string; email: string };
      this.issue(res, { id: p.sub, email: p.email }); // rotate both tokens
      return { ok: true };
    } catch {
      throw new UnauthorizedException();
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie('avs_access', cookieOpts);
    res.clearCookie('avs_refresh', { ...cookieOpts, path: '/api/v1/auth' });
    return { ok: true };
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.db.client.user.findUnique({ where: { id: user.id }, select: { id: true, email: true, name: true } });
  }
}
