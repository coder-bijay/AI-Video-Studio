import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import type { AuthContext } from '../common/auth-context.js';
import { unauthorized } from '../common/errors.js';
import { API_CONFIG, type ApiConfig } from '../config/app-config.js';
import { LOGGER, PRISMA } from '../infra/tokens.js';
import type { IssuedTokens } from './cookies.js';
import { TokenService } from './token.service.js';

export interface SessionTokens extends IssuedTokens {
  auth: AuthContext;
}

/**
 * Session lifecycle with refresh-token rotation and reuse detection.
 * - Each refresh consumes the presented token and issues a new one in the same session.
 * - Presenting an already-rotated token after the grace window means it was replayed:
 *   the whole session is revoked.
 * - Inside the grace window (parallel tabs refreshing at once) the late caller gets a fresh
 *   token instead of a logout.
 */
@Injectable()
export class SessionService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(LOGGER) private readonly logger: Logger,
    private readonly tokens: TokenService,
  ) {}

  async create(
    userId: string,
    userAgent: string | undefined,
    now = new Date(),
  ): Promise<SessionTokens> {
    const session = await this.prisma.session.create({
      data: {
        userId,
        userAgent: userAgent?.slice(0, 256) ?? null,
        expiresAt: new Date(now.getTime() + this.config.SESSION_MAX_AGE_SEC * 1000),
      },
    });
    return this.issue({ userId, sessionId: session.id }, session.expiresAt, now);
  }

  async refresh(rawToken: string | undefined, now = new Date()): Promise<SessionTokens> {
    if (!rawToken) throw unauthorized('Session expired');
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.tokens.hashRefresh(rawToken) },
      include: { session: true },
    });
    if (!record) throw unauthorized('Session expired');
    const { session } = record;
    if (session.revokedAt || session.expiresAt <= now || record.expiresAt <= now) {
      throw unauthorized('Session expired');
    }
    const auth = { userId: session.userId, sessionId: session.id };

    let rotatedAt = record.rotatedAt;
    if (rotatedAt === null) {
      const claimed = await this.prisma.refreshToken.updateMany({
        where: { id: record.id, rotatedAt: null },
        data: { rotatedAt: now },
      });
      if (claimed.count === 1) return this.issue(auth, session.expiresAt, now);
      // Lost a race with a concurrent refresh of the same token: fall through to grace check.
      const fresh = await this.prisma.refreshToken.findUnique({ where: { id: record.id } });
      rotatedAt = fresh?.rotatedAt ?? now;
    }

    const sinceRotationMs = now.getTime() - rotatedAt.getTime();
    if (sinceRotationMs <= this.config.REFRESH_REUSE_GRACE_SEC * 1000) {
      return this.issue(auth, session.expiresAt, now);
    }

    await this.revoke(session.id, 'refresh_token_reuse', now);
    this.logger.warn(
      { sessionId: session.id, userId: session.userId },
      'refresh token reuse detected; session revoked',
    );
    throw unauthorized('Session expired');
  }

  async isActive(ctx: AuthContext, now = new Date()): Promise<boolean> {
    const s = await this.prisma.session.findFirst({
      where: { id: ctx.sessionId, userId: ctx.userId, revokedAt: null, expiresAt: { gt: now } },
      select: { id: true },
    });
    return s !== null;
  }

  async revoke(sessionId: string, reason: string, now = new Date()): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: now, revokeReason: reason },
    });
  }

  async sessionIdForRefreshToken(rawToken: string): Promise<string | null> {
    const r = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.tokens.hashRefresh(rawToken) },
      select: { sessionId: true },
    });
    return r?.sessionId ?? null;
  }

  private async issue(
    auth: AuthContext,
    sessionExpiresAt: Date,
    now: Date,
  ): Promise<SessionTokens> {
    const refreshToken = this.tokens.newOpaqueToken();
    const refreshExpiry = Math.min(
      now.getTime() + this.config.REFRESH_TOKEN_TTL_SEC * 1000,
      sessionExpiresAt.getTime(),
    );
    await this.prisma.$transaction([
      this.prisma.refreshToken.create({
        data: {
          sessionId: auth.sessionId,
          tokenHash: this.tokens.hashRefresh(refreshToken),
          expiresAt: new Date(refreshExpiry),
        },
      }),
      this.prisma.session.update({ where: { id: auth.sessionId }, data: { lastUsedAt: now } }),
    ]);
    return {
      auth,
      accessToken: await this.tokens.signAccess(auth, now),
      accessMaxAgeSec: this.config.ACCESS_TOKEN_TTL_SEC,
      refreshToken,
      refreshMaxAgeSec: Math.max(1, Math.floor((refreshExpiry - now.getTime()) / 1000)),
    };
  }
}
