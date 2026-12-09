import { createHmac, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { jwtVerify, SignJWT } from 'jose';
import { API_CONFIG, type ApiConfig } from '../config/app-config.js';
import type { AuthContext } from '../common/auth-context.js';

const ISSUER = 'uvs-api';
const AUDIENCE = 'uvs-web';

@Injectable()
export class TokenService {
  private readonly accessKey: Uint8Array;

  constructor(@Inject(API_CONFIG) private readonly config: ApiConfig) {
    this.accessKey = new TextEncoder().encode(config.JWT_ACCESS_SECRET);
  }

  async signAccess(ctx: AuthContext, now = new Date()): Promise<string> {
    const iat = Math.floor(now.getTime() / 1000);
    return new SignJWT({ sid: ctx.sessionId, typ: 'access' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(ctx.userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(iat)
      .setExpirationTime(iat + this.config.ACCESS_TOKEN_TTL_SEC)
      .sign(this.accessKey);
  }

  /** Returns the auth context, or null for any invalid, expired or tampered token. */
  async verifyAccess(token: string): Promise<AuthContext | null> {
    try {
      const { payload } = await jwtVerify(token, this.accessKey, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ['HS256'],
      });
      if (payload.typ !== 'access' || typeof payload.sid !== 'string' || !payload.sub) return null;
      return { userId: payload.sub, sessionId: payload.sid };
    } catch {
      return null;
    }
  }

  newOpaqueToken(): string {
    return randomBytes(32).toString('base64url');
  }

  /** Refresh tokens are stored as keyed hashes so a DB leak does not yield usable tokens. */
  hashRefresh(token: string): string {
    return createHmac('sha256', this.config.JWT_REFRESH_SECRET).update(token).digest('hex');
  }
}
