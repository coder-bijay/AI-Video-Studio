import type { Platform } from '@uvs/shared-types';

export interface TokenSet {
  accessToken: string;
  /** Null when the platform has no refresh token (Instagram refreshes the access token itself). */
  refreshToken: string | null;
  expiresAt: Date | null;
  refreshExpiresAt: Date | null;
  scopes: string[];
}

export interface RemoteAccount {
  remoteId: string;
  displayName: string;
  handle: string | null;
  accountType: string | null;
  avatarUrl: string | null;
}

export interface PublishMetadata {
  title: string;
  caption: string;
  hashtags: string[];
  privacy: string | null;
  /** Thumbnail image (YouTube) or cover frame time (Instagram, TikTok). */
  thumbnail: { bytes: Uint8Array; mimeType: string } | null;
  coverTimeSec: number | null;
  /** YouTube only: let YouTube release a private upload at this time. */
  publishAt: Date | null;
  madeForKids: boolean;
  aiGenerated: boolean;
}

export interface VideoFile {
  path: string;
  sizeBytes: number;
  /** Signed URL the platform can download from (Instagram pulls the file). */
  publicUrl: string;
  durationSec: number;
}

export interface PublishContext {
  accessToken: string;
  account: { remoteId: string; handle: string | null };
}

/** Upload handle: a YouTube video id, an Instagram container id or a TikTok publish id. */
export interface UploadResult {
  remoteId: string;
}

export interface RemoteStatus {
  state: 'PROCESSING' | 'PUBLISHED' | 'FAILED';
  remotePostId?: string | null;
  url?: string | null;
  error?: string | null;
}

/** Counts for one published post; null where the platform does not give one to this app. */
export interface PostStats {
  views: number | null;
  likes: number | null;
  comments: number | null;
}

/** Limits that come from the connected account at publish time (TikTok creator info). */
export interface AccountLimits {
  privacy: string[] | null;
  maxDurationSec: number | null;
  canPost: boolean;
  reason: string | null;
}

export type PlatformErrorKind =
  'AUTH' | 'PERMISSION' | 'RATE_LIMIT' | 'INVALID' | 'UNAVAILABLE' | 'UNKNOWN';

/** Messages are safe to store and show: they never contain tokens or raw response bodies. */
export class PlatformError extends Error {
  constructor(
    readonly kind: PlatformErrorKind,
    message: string,
    readonly retryable = kind === 'RATE_LIMIT' || kind === 'UNAVAILABLE',
  ) {
    super(message);
    this.name = 'PlatformError';
  }
}

export interface SocialAdapter {
  readonly platform: Platform;
  readonly mode: 'live' | 'mock';
  /** `demoChannel` is only read by the mock adapter (one stand-in channel per project). */
  authorizeUrl(p: {
    state: string;
    codeChallenge: string;
    redirectUri: string;
    demoChannel?: string;
  }): string;
  exchangeCode(p: { code: string; codeVerifier: string; redirectUri: string }): Promise<TokenSet>;
  refresh(p: { refreshToken: string | null; accessToken: string }): Promise<TokenSet>;
  account(accessToken: string): Promise<RemoteAccount>;
  revoke(accessToken: string): Promise<void>;
  limits(ctx: PublishContext): Promise<AccountLimits>;
  upload(
    ctx: PublishContext,
    file: VideoFile,
    meta: PublishMetadata,
    marker: string,
  ): Promise<UploadResult>;
  status(ctx: PublishContext, remoteId: string): Promise<RemoteStatus>;
  /** Post-publish analytics: views, likes and comments of a published post. */
  stats(ctx: PublishContext, remotePostId: string): Promise<PostStats>;
  /**
   * Reconciliation: a post this job already made since a time, if any. YouTube matches the
   * hidden marker tag; Instagram matches the exact caption; TikTok relies on its publish id.
   */
  find(
    ctx: PublishContext,
    ref: { marker: string; caption: string },
    since: Date,
  ): Promise<RemoteStatus | null>;
}
