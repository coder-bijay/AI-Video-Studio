import { randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient, SocialAccount } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import {
  accessTokenFor,
  createSocialAdapters,
  missingScopes,
  pkce,
  PLATFORM_INFO,
  PlatformError,
  sealTokens,
  sha256Hex,
  type SocialAdapter,
  TokenCipher,
} from '@uvs/publishing-core';
import type { Platform } from '@uvs/shared-types';
import type { OAuthCallback } from '@uvs/validation';
import { AppError } from '../common/errors.js';
import { assertFound } from '../common/owner-scope.js';
import { API_CONFIG, type ApiConfig } from '../config/app-config.js';
import { LOGGER, PRISMA } from '../infra/tokens.js';

const STATE_TTL_MS = 10 * 60_000;
const PLATFORMS: Platform[] = ['YOUTUBE', 'INSTAGRAM', 'TIKTOK'];

const unprocessable = (code: string, message: string) =>
  new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message);

export const toAccountView = (a: SocialAccount) => {
  const info = PLATFORM_INFO[a.platform];
  const missing = missingScopes(a.platform, a.scopes);
  return {
    id: a.id,
    platform: a.platform,
    displayName: a.displayName,
    handle: a.handle,
    accountType: a.accountType,
    avatarUrl: a.avatarUrl,
    status: a.status,
    scopes: a.scopes.map((s) => ({ scope: s, label: info.scopeLabels[s] ?? s })),
    missingScopes: missing.map((s) => ({ scope: s, label: info.scopeLabels[s] ?? s })),
    tokenExpiresAt: a.tokenExpiresAt?.toISOString() ?? null,
    lastCheckedAt: a.lastCheckedAt?.toISOString() ?? null,
    lastError: a.lastError,
    connectedAt: a.connectedAt.toISOString(),
  };
};
export type AccountView = ReturnType<typeof toAccountView>;

/**
 * Connected social accounts (Phase 11). Tokens are encrypted before they are stored and never
 * leave this service: views carry status, scopes and expiry only.
 */
@Injectable()
export class SocialService {
  readonly adapters: Record<Platform, SocialAdapter | null>;
  private readonly cipher: TokenCipher | null;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {
    this.adapters = createSocialAdapters(config);
    this.cipher = config.ENCRYPTION_KEY
      ? new TokenCipher(
          config.ENCRYPTION_KEY,
          (config.ENCRYPTION_KEY_PREVIOUS ?? '')
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
        )
      : null;
  }

  private vault() {
    if (!this.cipher)
      throw new AppError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'ENCRYPTION_NOT_CONFIGURED',
        'Account connections need ENCRYPTION_KEY to be set on the server',
      );
    return this.cipher;
  }

  private adapter(platform: Platform) {
    const a = this.adapters[platform];
    if (!a)
      throw unprocessable(
        'PLATFORM_NOT_CONFIGURED',
        `${PLATFORM_INFO[platform].label} is not set up on this server yet (missing app credentials)`,
      );
    return a;
  }

  redirectUri = (platform: Platform) =>
    `${this.config.WEB_URL}/integrations/callback/${platform.toLowerCase()}`;

  /** Platform rules, requirements and whether each can be connected here (P11-FE-02). */
  platforms() {
    return PLATFORMS.map((p) => ({
      ...PLATFORM_INFO[p],
      configured: !!this.adapters[p] && !!this.cipher,
      mode: this.adapters[p]?.mode ?? null,
    }));
  }

  /** Starts OAuth: a single-use, hashed, 10-minute state bound to this user, plus PKCE. */
  async connect(ownerId: string, platform: Platform) {
    const cipher = this.vault();
    const adapter = this.adapter(platform);
    const state = randomBytes(32).toString('base64url');
    const { verifier, challenge } = pkce();
    const redirectUri = this.redirectUri(platform);
    await this.prisma.oAuthState.create({
      data: {
        ownerId,
        platform,
        stateHash: sha256Hex(state),
        verifierEnc: cipher.encrypt(verifier, `oauth:${ownerId}:${platform}`),
        redirectUri,
        expiresAt: new Date(Date.now() + STATE_TTL_MS),
      },
    });
    return { authorizeUrl: adapter.authorizeUrl({ state, codeChallenge: challenge, redirectUri }) };
  }

  async callback(ownerId: string, platform: Platform, input: OAuthCallback) {
    const cipher = this.vault();
    const adapter = this.adapter(platform);
    const now = new Date();
    const stateHash = sha256Hex(input.state);
    // Consume the state atomically: wrong user, platform, expired or reused all fail the same way.
    const used = await this.prisma.oAuthState.updateMany({
      where: { stateHash, ownerId, platform, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (used.count !== 1)
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        'OAUTH_STATE_INVALID',
        'This connection link expired or was already used. Start again.',
      );
    if (input.error || !input.code)
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        'OAUTH_DECLINED',
        `${PLATFORM_INFO[platform].label} did not grant access${input.errorDescription ? `: ${input.errorDescription}` : ''}`,
      );
    const row = await this.prisma.oAuthState.findUniqueOrThrow({ where: { stateHash } });
    const verifier = cipher.decrypt(row.verifierEnc, `oauth:${ownerId}:${platform}`);
    try {
      const tokens = await adapter.exchangeCode({
        code: input.code,
        codeVerifier: verifier,
        redirectUri: row.redirectUri,
      });
      const remote = await adapter.account(tokens.accessToken);
      const ids = { ownerId, platform, remoteId: remote.remoteId };
      const sealed = sealTokens(cipher, ids, tokens);
      const status = missingScopes(platform, sealed.scopes).length
        ? 'NEEDS_PERMISSIONS'
        : 'CONNECTED';
      const profile = {
        displayName: remote.displayName,
        handle: remote.handle,
        accountType: remote.accountType,
        avatarUrl: remote.avatarUrl,
      };
      const account = await this.prisma.socialAccount.upsert({
        where: { ownerId_platform_remoteId: ids },
        create: { ...ids, ...profile, ...sealed, status, lastCheckedAt: now },
        update: {
          ...profile,
          ...sealed,
          status,
          lastError: null,
          lastCheckedAt: now,
          connectedAt: now,
          disconnectedAt: null,
        },
      });
      this.logger.info({ platform, accountId: account.id, status }, 'social account connected');
      return toAccountView(account);
    } catch (err) {
      throw this.platformFailure(err);
    }
  }

  private platformFailure(err: unknown) {
    if (err instanceof PlatformError)
      return new AppError(HttpStatus.BAD_GATEWAY, 'PLATFORM_ERROR', err.message);
    return err;
  }

  async list(ownerId: string) {
    const rows = await this.prisma.socialAccount.findMany({
      where: { ownerId, status: { not: 'DISCONNECTED' } },
      orderBy: [{ platform: 'asc' }, { connectedAt: 'asc' }],
    });
    return rows.map(toAccountView);
  }

  async owned(ownerId: string, id: string) {
    return assertFound(
      await this.prisma.socialAccount.findFirst({
        where: { id, ownerId, status: { not: 'DISCONNECTED' } },
      }),
      'Account',
    );
  }

  /** A usable token for an account (refreshing and re-encrypting as needed). Server-side only. */
  async token(account: SocialAccount) {
    return accessTokenFor(account, this.vault(), this.adapter(account.platform), async (u) => {
      await this.prisma.socialAccount.update({ where: { id: account.id }, data: u });
    });
  }

  /** Health and capability check (P11-BE-04): refresh if needed, then ask the platform. */
  async check(ownerId: string, id: string) {
    const a = await this.owned(ownerId, id);
    const now = new Date();
    try {
      const { accessToken, scopesMissing } = await this.token(a);
      const remote = await this.adapter(a.platform).account(accessToken);
      const limits = await this.adapter(a.platform)
        .limits({ accessToken, account: { remoteId: a.remoteId, handle: a.handle } })
        .catch(() => null);
      const updated = await this.prisma.socialAccount.update({
        where: { id: a.id },
        data: {
          displayName: remote.displayName,
          handle: remote.handle,
          accountType: remote.accountType,
          status: scopesMissing.length ? 'NEEDS_PERMISSIONS' : 'CONNECTED',
          lastError: limits && !limits.canPost ? limits.reason : null,
          lastCheckedAt: now,
        },
      });
      return { ...toAccountView(updated), limits };
    } catch (err) {
      if (!(err instanceof PlatformError)) throw err;
      const status =
        err.kind === 'AUTH' ? (/revok/i.test(err.message) ? 'REVOKED' : 'EXPIRED') : 'ERROR';
      const updated = await this.prisma.socialAccount.update({
        where: { id: a.id },
        data: { status, lastError: err.message, lastCheckedAt: now },
      });
      this.logger.warn(
        { platform: a.platform, accountId: a.id, status },
        'social account check failed',
      );
      return { ...toAccountView(updated), limits: null };
    }
  }

  /** Revokes at the platform when it supports that, then forgets the tokens (AC-11.1). */
  async disconnect(ownerId: string, id: string) {
    const a = await this.owned(ownerId, id);
    if (a.accessTokenEnc && this.cipher && this.adapters[a.platform]) {
      try {
        const { accessToken } = await this.token(a);
        await this.adapter(a.platform).revoke(accessToken);
      } catch {
        // Revocation is best effort: the tokens are deleted here either way.
      }
    }
    await this.prisma.socialAccount.update({
      where: { id: a.id },
      data: {
        status: 'DISCONNECTED',
        accessTokenEnc: null,
        refreshTokenEnc: null,
        tokenExpiresAt: null,
        refreshExpiresAt: null,
        disconnectedAt: new Date(),
      },
    });
    this.logger.info({ platform: a.platform, accountId: a.id }, 'social account disconnected');
  }
}
