import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import { unauthorized } from './errors.js';

export interface AuthContext {
  userId: string;
  sessionId: string;
}

declare module 'express' {
  interface Request {
    auth?: AuthContext;
  }
}

export const IS_PUBLIC = 'uvs:isPublic';
/** Opt a route out of authentication. Everything else requires a valid session. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Injects the authenticated owner identity. Services must scope every query by `userId`. */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthContext => {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!req.auth) throw unauthorized();
    return req.auth;
  },
);
