import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { type AuthContext, CurrentUser, Public } from '../common/auth-context.js';
import { unauthorized } from '../common/errors.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { API_CONFIG, type ApiConfig, cookieSecure } from '../config/app-config.js';
import { UsersService } from '../users/users.service.js';
import { type LoginDto, loginSchema } from './auth.dto.js';
import {
  clearAuthCookies,
  cookieNames,
  type CookieNames,
  setAuthCookies,
  setCsrfCookie,
} from './cookies.js';
import { PasswordService } from './password.service.js';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';

/** Read at request time (validated in app-config); tests raise it to avoid tripping the limiter. */
const authRateLimit = () => Number(process.env.AUTH_RATE_LIMIT_PER_MIN ?? 10);

const readCookie = (req: Request, name: string): string | undefined => {
  const v: unknown = (req.cookies as Record<string, unknown> | undefined)?.[name];
  return typeof v === 'string' && v ? v : undefined;
};

@Controller('auth')
export class AuthController {
  private readonly secure: boolean;
  private readonly names: CookieNames;

  constructor(
    @Inject(API_CONFIG) config: ApiConfig,
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService,
  ) {
    this.secure = cookieSecure(config);
    this.names = cookieNames(this.secure);
  }

  /** Issues (or reuses) the CSRF cookie and returns the token for the X-CSRF-Token header. */
  @Public()
  @Get('csrf')
  csrf(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const existing = readCookie(req, this.names.csrf);
    const csrfToken = existing && existing.length >= 32 ? existing : this.tokens.newOpaqueToken();
    setCsrfCookie(res, this.names, this.secure, csrfToken);
    return { csrfToken };
  }

  @Public()
  @Throttle({ default: { limit: authRateLimit, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodPipe(loginSchema)) dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = await this.users.findByEmail(dto.email);
    const ok = user
      ? await this.passwords.verify(user.passwordHash, dto.password)
      : await this.passwords.verifyAgainstDummy(dto.password);
    if (!user || !ok) throw unauthorized('Invalid email or password');
    const issued = await this.sessions.create(user.id, req.header('user-agent'));
    setAuthCookies(res, this.names, this.secure, issued);
    return { user: await this.users.toProfile(user) };
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      const issued = await this.sessions.refresh(readCookie(req, this.names.refresh));
      setAuthCookies(res, this.names, this.secure, issued);
      return { ok: true, accessExpiresInSec: issued.accessMaxAgeSec };
    } catch (err) {
      clearAuthCookies(res, this.names, this.secure);
      throw err;
    }
  }

  /** Public so an expired access token can still log out; revokes the session server-side. */
  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const access = readCookie(req, this.names.access);
    const refresh = readCookie(req, this.names.refresh);
    const fromAccess = access ? await this.tokens.verifyAccess(access) : null;
    const sessionId =
      fromAccess?.sessionId ??
      (refresh ? await this.sessions.sessionIdForRefreshToken(refresh) : null);
    if (sessionId) await this.sessions.revoke(sessionId, 'logout');
    clearAuthCookies(res, this.names, this.secure);
  }

  @Get('me')
  async me(@CurrentUser() auth: AuthContext) {
    return { user: await this.users.toProfile(await this.users.getById(auth.userId)) };
  }
}
