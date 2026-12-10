import { createHash, randomUUID } from 'node:crypto';
import type { Platform } from '@uvs/shared-types';
import { PLATFORM_INFO } from '../platforms.js';
import {
  type AccountLimits,
  PlatformError,
  type PublishContext,
  type PublishMetadata,
  type PostStats,
  type RemoteStatus,
  type SocialAdapter,
  type TokenSet,
  type VideoFile,
} from '../types.js';

interface MockPost {
  marker: string;
  at: Date;
  polls: number;
  meta: PublishMetadata;
}

/**
 * Stand-in for a platform in development and tests (never in production). The consent step is
 * skipped: the authorize URL points straight back to the callback with a code. A code that
 * contains `limited` grants only the first scope, so missing permissions can be tried out.
 */
export class MockSocialAdapter implements SocialAdapter {
  readonly mode = 'mock' as const;
  /** Shared within a process so retries can find earlier posts (reconciliation). */
  static readonly posts = new Map<string, MockPost>();
  /** Test hooks: fail the next upload with this error, or after creating the post (lost response). */
  failNextUpload: PlatformError | null = null;
  loseNextUploadResponse = false;
  uploads = 0;

  constructor(readonly platform: Platform) {}

  authorizeUrl(p: { state: string; redirectUri: string; demoChannel?: string }) {
    const channel = p.demoChannel
      ?.toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 20);
    const code = `mock-${channel ? `channel_${channel}-` : ''}${randomUUID()}`;
    const q = new URLSearchParams({ code, state: p.state });
    return `${p.redirectUri}?${q.toString()}`;
  }

  /**
   * Which stand-in account a code or token stands for: "limited" (missing a permission), a named
   * extra channel (`channel_kids` in the code: one per project in demos and tests), or the default.
   */
  private static seedOf(text: string) {
    if (text.includes('limited')) return 'limited';
    const channel = /channel_([a-z0-9]{1,20})/.exec(text)?.[1];
    return channel ? `channel_${channel}` : 'user';
  }

  private tokens(seed: string, limited: boolean): TokenSet {
    const scopes = PLATFORM_INFO[this.platform].requiredScopes;
    return {
      accessToken: `mock-access-${seed}-${randomUUID()}`,
      refreshToken: this.platform === 'INSTAGRAM' ? null : `mock-refresh-${seed}`,
      expiresAt: new Date(Date.now() + 3600_000),
      refreshExpiresAt: null,
      scopes: limited ? scopes.slice(0, 1) : [...scopes],
    };
  }

  exchangeCode(p: { code: string }) {
    if (!p.code.startsWith('mock-'))
      return Promise.reject(new PlatformError('INVALID', 'Unknown code'));
    return Promise.resolve(
      this.tokens(MockSocialAdapter.seedOf(p.code), p.code.includes('limited')),
    );
  }

  refresh(p: { refreshToken: string | null; accessToken: string }) {
    const t = p.refreshToken ?? p.accessToken;
    if (t.includes('revoked'))
      return Promise.reject(new PlatformError('AUTH', 'Access was revoked; reconnect'));
    return Promise.resolve(this.tokens(MockSocialAdapter.seedOf(t), t.includes('limited')));
  }

  account(accessToken: string) {
    if (accessToken.includes('revoked'))
      return Promise.reject(new PlatformError('AUTH', 'Access was revoked; reconnect'));
    const base = { YOUTUBE: 'Demo Channel', INSTAGRAM: 'demo.studio', TIKTOK: 'demostudio' }[
      this.platform
    ];
    const channel = /channel_([a-z0-9]{1,20})/.exec(accessToken)?.[1];
    const name = channel ? `${base} ${channel}` : base;
    return Promise.resolve({
      // A limited grant or a named channel is a different account, so they sit side by side.
      remoteId: `mock-${this.platform.toLowerCase()}-account${accessToken.includes('limited') ? '-limited' : ''}${channel ? `-${channel}` : ''}`,
      displayName: name,
      handle: name.replace(/\s/g, '').toLowerCase(),
      accountType: this.platform === 'INSTAGRAM' ? 'BUSINESS' : 'creator',
      avatarUrl: null,
    });
  }

  revoke() {
    return Promise.resolve();
  }

  limits(): Promise<AccountLimits> {
    return Promise.resolve(
      this.platform === 'TIKTOK'
        ? {
            privacy: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'],
            maxDurationSec: 600,
            canPost: true,
            reason: null,
          }
        : { privacy: null, maxDurationSec: null, canPost: true, reason: null },
    );
  }

  upload(_ctx: PublishContext, file: VideoFile, meta: PublishMetadata, marker: string) {
    this.uploads++;
    if (this.failNextUpload) {
      const e = this.failNextUpload;
      this.failNextUpload = null;
      return Promise.reject(e);
    }
    const id = `mock-${this.platform.toLowerCase()}-${createHash('sha256')
      .update(marker + file.path)
      .digest('hex')
      .slice(0, 12)}`;
    MockSocialAdapter.posts.set(id, { marker, at: new Date(), polls: 0, meta });
    if (this.loseNextUploadResponse) {
      this.loseNextUploadResponse = false;
      return Promise.reject(new PlatformError('UNAVAILABLE', 'Upload response lost (timed out)'));
    }
    return Promise.resolve({ remoteId: id });
  }

  private url(id: string) {
    return `https://mock.social.invalid/${this.platform.toLowerCase()}/${id}`;
  }

  /** Stand-in counts that grow with the post's age, so analytics can be shown and tested. */
  stats(_ctx: PublishContext, remotePostId: string): Promise<PostStats> {
    const p = MockSocialAdapter.posts.get(remotePostId);
    const seed = createHash('sha256').update(remotePostId).digest().readUInt16BE(0);
    const hours = p ? Math.max(1, (Date.now() - p.at.getTime()) / 3_600_000) : 1;
    const views = Math.round((50 + (seed % 450)) * Math.log2(1 + hours));
    return Promise.resolve({
      views,
      likes: Math.round(views * (0.04 + (seed % 7) / 100)),
      comments: Math.round(views * 0.006),
    });
  }

  status(_ctx: PublishContext, remoteId: string): Promise<RemoteStatus> {
    const p = MockSocialAdapter.posts.get(remoteId);
    if (!p) return Promise.resolve({ state: 'FAILED', error: 'The post no longer exists' });
    p.polls++;
    return Promise.resolve(
      p.polls < 2
        ? { state: 'PROCESSING' }
        : { state: 'PUBLISHED', remotePostId: remoteId, url: this.url(remoteId) },
    );
  }

  find(
    _ctx: PublishContext,
    ref: { marker: string; caption: string },
    since: Date,
  ): Promise<RemoteStatus | null> {
    for (const [id, p] of MockSocialAdapter.posts)
      if (p.marker === ref.marker && p.at >= since)
        return Promise.resolve({ state: 'PUBLISHED', remotePostId: id, url: this.url(id) });
    return Promise.resolve(null);
  }
}
