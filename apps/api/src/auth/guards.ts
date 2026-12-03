import { timingSafeEqual } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_PUBLIC } from '../common/auth-context.js';
import { forbidden, unauthorized } from '../common/errors.js';
import { API_CONFIG, type ApiConfig, cookieSecure } from '../config/app-config.js';
import { cookieNames, type CookieNames } from './cookies.js';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function cookie(req: Request, name: string): string | undefined {
  const v: unknown = (req.cookies as Record<string, unknown> | undefined)?.[name];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** Global guard: every route needs a valid access token for an active session unless @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly names: CookieNames;

  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    @Inject(API_CONFIG) config: ApiConfig,
  ) {
    this.names = cookieNames(cookieSecure(config));
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    const token = cookie(req, this.names.access);
    if (!token) throw unauthorized();
    const auth = await this.tokens.verifyAccess(token);
    if (!auth || !(await this.sessions.isActive(auth))) throw unauthorized('Session expired');
    req.auth = auth;
    return true;
  }
}

/**
 * Global double-submit CSRF guard for unsafe methods: the X-CSRF-Token header must match the
 * CSRF cookie. A cross-site page can make the browser send cookies but cannot read them to set
 * the header. Applies to public routes too (login CSRF).
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly names: CookieNames;

  constructor(@Inject(API_CONFIG) config: ApiConfig) {
    this.names = cookieNames(cookieSecure(config));
  }

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(req.method)) return true;
    const fromCookie = cookie(req, this.names.csrf);
    const fromHeader = req.header('x-csrf-token');
    if (!fromCookie || !fromHeader || fromCookie.length < 32) {
      throw forbidden('CSRF_INVALID', 'Missing or invalid CSRF token');
    }
    const a = Buffer.from(fromCookie);
    const b = Buffer.from(fromHeader);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw forbidden('CSRF_INVALID', 'Missing or invalid CSRF token');
    }
    return true;
  }
}
