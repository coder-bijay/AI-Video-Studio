import { randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient, SocialAccount } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import {
  accessTokenFor,
  APP_KEY_ENV,
  appKeySource,
  appSecretContext,
  SocialAdapterRegistry,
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
import type { LinkProjectAccount, OAuthCallback, SaveAppCredential } from '@uvs/validation';
import { AppError, conflict } from '../common/errors.js';
import { assertFound } from '../common/owner-scope.js';
import { API_CONFIG, type ApiConfig } from '../config/app-config.js';
import { LOGGER, PRISMA } from '../infra/tokens.js';

const STATE_TTL_MS = 10 * 60_000;
/** Posts still waiting to go out; an account cannot leave a project while it has any. */
const PENDING_POSTS = ['SCHEDULED', 'QUEUED', 'UPLOADING', 'PROCESSING'] as const;
const withProjects = {
  projects: {
    include: { project: { select: { id: true, name: true, status: true } } },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.SocialAccountInclude;
type AccountWithProjects = Prisma.SocialAccountGetPayload<{ include: typeof withProjects }>;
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

/** An account with the projects it posts for (Phase 19). */
export const toAccountWithProjects = (a: AccountWithProjects) => ({
  ...toAccountView(a),
  projects: a.projects.map((l) => ({
    id: l.project.id,
    name: l.project.name,
    archived: l.project.status === 'ARCHIVED',
    isDefault: l.isDefault,
  })),
});

/**
 * Connected social accounts (Phase 11). Tokens are encrypted before they are stored and never
 * leave this service: views carry status, scopes and expiry only.
 */
@Injectable()
export class SocialService {
  private readonly registry: SocialAdapterRegistry;
  private readonly cipher: TokenCipher | null;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {
    this.cipher = config.ENCRYPTION_KEY
      ? new TokenCipher(
          config.ENCRYPTION_KEY,
          (config.ENCRYPTION_KEY_PREVIOUS ?? '')
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
        )
      : null;
    // Environment keys plus the ones an admin saved in the app (Phase 24), rebuilt every 30 s.
    this.registry = new SocialAdapterRegistry(
      config,
      () => this.prisma.platformAppCredential.findMany(),
      this.cipher,
    );
  }

  /** The platform adapters to use now (keys saved in the app are picked up without a restart). */
  adapters(): Promise<Record<Platform, SocialAdapter | null>> {
    return this.registry.current();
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

  private async adapter(platform: Platform) {
    const a = (await this.adapters())[platform];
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
  async platforms() {
    const adapters = await this.adapters();
    const stored = await this.prisma.platformAppCredential.findMany({ select: { platform: true } });
    return PLATFORMS.map((p) => ({
      ...PLATFORM_INFO[p],
      configured: !!adapters[p] && !!this.cipher,
      mode: adapters[p]?.mode ?? null,
      /** Where the app keys come from: the server's environment, the app's settings, or nowhere yet. */
      keySource: appKeySource(this.config, p, stored),
      /** Register exactly this URL as the OAuth redirect in the platform's developer console. */
      redirectUri: this.redirectUri(p),
    }));
  }

  /** Starts OAuth: a single-use, hashed, 10-minute state bound to this user, plus PKCE. */
  async connect(ownerId: string, platform: Platform, projectId?: string) {
    const cipher = this.vault();
    const adapter = await this.adapter(platform);
    const project = projectId ? await this.activeProject(ownerId, projectId) : null;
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
        projectId: projectId ?? null,
        expiresAt: new Date(Date.now() + STATE_TTL_MS),
      },
    });
    return {
      authorizeUrl: adapter.authorizeUrl({
        state,
        codeChallenge: challenge,
        redirectUri,
        // Mock mode only: each project gets its own stand-in channel, as real projects would.
        ...(project ? { demoChannel: project.name } : {}),
      }),
    };
  }

  async callback(ownerId: string, platform: Platform, input: OAuthCallback) {
    const cipher = this.vault();
    const adapter = await this.adapter(platform);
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
      // Connected from a project: the account posts for it, pre-selected if the project has no
      // default on this platform yet. A project archived meanwhile is skipped.
      let linkedProjectId: string | null = null;
      if (row.projectId) {
        const project = await this.prisma.project.findFirst({
          where: { id: row.projectId, ownerId, status: { not: 'ARCHIVED' } },
          select: { id: true },
        });
        if (project) {
          const hasDefault = await this.prisma.projectSocialAccount.count({
            where: { projectId: project.id, isDefault: true, socialAccount: { platform } },
          });
          await this.prisma.projectSocialAccount.upsert({
            where: {
              projectId_socialAccountId: { projectId: project.id, socialAccountId: account.id },
            },
            create: {
              ownerId,
              projectId: project.id,
              socialAccountId: account.id,
              isDefault: hasDefault === 0,
            },
            update: {},
          });
          linkedProjectId = project.id;
        }
      }
      return { ...toAccountView(account), linkedProjectId };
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
      include: withProjects,
    });
    return rows.map(toAccountWithProjects);
  }

  private async activeProject(ownerId: string, projectId: string) {
    const p = assertFound(
      await this.prisma.project.findFirst({
        where: { id: projectId, ownerId },
        select: { id: true, name: true, status: true },
      }),
      'Project',
    );
    if (p.status === 'ARCHIVED') throw conflict('PROJECT_ARCHIVED', 'This project is archived');
    return p;
  }

  /** The accounts a project posts to (Phase 19). Disconnected accounts are not listed. */
  async projectAccounts(ownerId: string, projectId: string) {
    assertFound(
      await this.prisma.project.findFirst({
        where: { id: projectId, ownerId },
        select: { id: true },
      }),
      'Project',
    );
    const links = await this.prisma.projectSocialAccount.findMany({
      where: { ownerId, projectId, socialAccount: { status: { not: 'DISCONNECTED' } } },
      include: { socialAccount: true },
      orderBy: [{ socialAccount: { platform: 'asc' } }, { createdAt: 'asc' }],
    });
    return links.map((l) => ({ ...toAccountView(l.socialAccount), isDefault: l.isDefault }));
  }

  /** Lets a project post to one of the owner's accounts (idempotent; updates "default"). */
  async link(ownerId: string, projectId: string, accountId: string, dto: LinkProjectAccount) {
    await this.activeProject(ownerId, projectId);
    const account = await this.owned(ownerId, accountId);
    await this.prisma.projectSocialAccount.upsert({
      where: { projectId_socialAccountId: { projectId, socialAccountId: account.id } },
      create: { ownerId, projectId, socialAccountId: account.id, isDefault: dto.isDefault },
      update: { isDefault: dto.isDefault },
    });
    this.logger.info({ projectId, accountId: account.id }, 'social account linked to project');
    return { ...toAccountView(account), isDefault: dto.isDefault };
  }

  /** Stops a project posting to an account. Refused while that project has posts waiting on it. */
  async unlink(ownerId: string, projectId: string, accountId: string) {
    assertFound(
      await this.prisma.project.findFirst({
        where: { id: projectId, ownerId },
        select: { id: true },
      }),
      'Project',
    );
    const link = assertFound(
      await this.prisma.projectSocialAccount.findFirst({
        where: { ownerId, projectId, socialAccountId: accountId },
      }),
      'Linked account',
    );
    const items = await this.prisma.contentItem.findMany({
      where: { ownerId, projectId },
      select: { id: true },
    });
    const pending = await this.prisma.publishJob.count({
      where: {
        ownerId,
        socialAccountId: accountId,
        status: { in: [...PENDING_POSTS] },
        contentItemId: { in: items.map((i) => i.id) },
      },
    });
    if (pending)
      throw conflict(
        'ACCOUNT_HAS_PENDING_POSTS',
        `This account has ${String(pending)} post${pending === 1 ? '' : 's'} from this project waiting to go out. Cancel them first.`,
      );
    await this.prisma.projectSocialAccount.delete({ where: { id: link.id } });
    this.logger.info({ projectId, accountId }, 'social account unlinked from project');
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
    const adapter = await this.adapter(account.platform);
    return accessTokenFor(account, this.vault(), adapter, async (u) => {
      await this.prisma.socialAccount.update({ where: { id: account.id }, data: u });
    });
  }

  /** Health and capability check (P11-BE-04): refresh if needed, then ask the platform. */
  async check(ownerId: string, id: string) {
    const a = await this.owned(ownerId, id);
    const now = new Date();
    try {
      const { accessToken, scopesMissing } = await this.token(a);
      const adapter = await this.adapter(a.platform);
      const remote = await adapter.account(accessToken);
      const limits = await adapter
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
    if (a.accessTokenEnc && this.cipher && (await this.adapters())[a.platform]) {
      try {
        const { accessToken } = await this.token(a);
        await (await this.adapter(a.platform)).revoke(accessToken);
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

  /** Admins only: each platform's app keys as the app sees them (the secret is never returned). */
  async appCredentials() {
    const stored = await this.prisma.platformAppCredential.findMany();
    return PLATFORMS.map((p) => {
      const saved = stored.find((s) => s.platform === p);
      const source = appKeySource(this.config, p, stored);
      const envId = this.config[APP_KEY_ENV[p].id];
      return {
        platform: p,
        label: PLATFORM_INFO[p].label,
        source,
        clientId:
          source === 'env' ? (typeof envId === 'string' ? envId : null) : (saved?.clientId ?? null),
        hasSecret: source !== 'none',
        updatedAt: saved?.updatedAt.toISOString() ?? null,
        redirectUri: this.redirectUri(p),
        envNames: [APP_KEY_ENV[p].id, APP_KEY_ENV[p].secret],
      };
    });
  }

  /** Admins only: saves a platform's app keys (the secret encrypted); used by every service within 30 s. */
  async saveAppCredential(userId: string, platform: Platform, input: SaveAppCredential) {
    const cipher = this.vault();
    if (appKeySource(this.config, platform, []) === 'env')
      throw conflict(
        'APP_KEYS_FROM_ENV',
        `${PLATFORM_INFO[platform].label} keys are set in the server's environment, which takes priority. Change them there.`,
      );
    const data = {
      clientId: input.clientId,
      clientSecretEnc: cipher.encrypt(input.clientSecret, appSecretContext(platform)),
      updatedById: userId,
    };
    await this.prisma.platformAppCredential.upsert({
      where: { platform },
      create: { platform, ...data },
      update: data,
    });
    this.registry.invalidate();
    this.logger.info({ platform, userId }, 'platform app keys saved');
    return (await this.appCredentials()).find((c) => c.platform === platform);
  }

  /** Admins only: forgets saved app keys (connected accounts stay, but cannot refresh until keys return). */
  async deleteAppCredential(userId: string, platform: Platform) {
    await this.prisma.platformAppCredential.deleteMany({ where: { platform } });
    this.registry.invalidate();
    this.logger.info({ platform, userId }, 'platform app keys removed');
  }
}
