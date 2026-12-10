import { readFile } from 'node:fs/promises';
import { captionWithTags, expiresIn, type Fetch, form, request } from '../http.js';
import { PLATFORM_INFO } from '../platforms.js';
import {
  type AccountLimits,
  PlatformError,
  type PublishContext,
  type PublishMetadata,
  type PostStats,
  type RemoteAccount,
  type RemoteStatus,
  type SocialAdapter,
  type TokenSet,
  type UploadResult,
  type VideoFile,
} from '../types.js';

const num = (v: unknown) =>
  v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v);

const AUTH = 'https://www.tiktok.com/v2/auth/authorize/';
const API = 'https://open.tiktokapis.com/v2';
const CHUNK = 10 * 1024 * 1024;

interface TikTokToken {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  scope?: string;
}

/** TikTok Content Posting API, Direct Post with file upload. */
export class TikTokAdapter implements SocialAdapter {
  readonly platform = 'TIKTOK' as const;
  readonly mode = 'live' as const;
  constructor(
    private readonly clientKey: string,
    private readonly clientSecret: string,
    private readonly f: Fetch = fetch,
  ) {}

  authorizeUrl(p: { state: string; codeChallenge: string; redirectUri: string }) {
    const q = new URLSearchParams({
      client_key: this.clientKey,
      redirect_uri: p.redirectUri,
      response_type: 'code',
      scope: PLATFORM_INFO.TIKTOK.requiredScopes.join(','),
      state: p.state,
      code_challenge: p.codeChallenge,
      code_challenge_method: 'S256',
    });
    return `${AUTH}?${q.toString()}`;
  }

  private toTokens(t: TikTokToken): TokenSet {
    return {
      accessToken: t.access_token,
      refreshToken: t.refresh_token ?? null,
      expiresAt: expiresIn(t.expires_in),
      refreshExpiresAt: expiresIn(t.refresh_expires_in),
      scopes: (t.scope ?? '').split(',').filter(Boolean),
    };
  }

  async exchangeCode(p: { code: string; codeVerifier: string; redirectUri: string }) {
    const { data } = await request<TikTokToken>(
      this.f,
      `${API}/oauth/token/`,
      'Connecting TikTok',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form({
          client_key: this.clientKey,
          client_secret: this.clientSecret,
          code: p.code,
          grant_type: 'authorization_code',
          redirect_uri: p.redirectUri,
          code_verifier: p.codeVerifier,
        }),
      },
    );
    return this.toTokens(data);
  }

  async refresh(p: { refreshToken: string | null }) {
    if (!p.refreshToken) throw new PlatformError('AUTH', 'TikTok access expired; reconnect');
    const { data } = await request<TikTokToken>(
      this.f,
      `${API}/oauth/token/`,
      'Refreshing TikTok access',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form({
          client_key: this.clientKey,
          client_secret: this.clientSecret,
          grant_type: 'refresh_token',
          refresh_token: p.refreshToken,
        }),
      },
    ).catch((err: unknown) => {
      if (err instanceof PlatformError && (err.kind === 'INVALID' || err.kind === 'AUTH'))
        throw new PlatformError('AUTH', 'TikTok access was revoked or expired; reconnect');
      throw err;
    });
    return this.toTokens(data);
  }

  private auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async account(accessToken: string): Promise<RemoteAccount> {
    const { data } = await request<{
      data?: {
        user?: { open_id: string; display_name: string; username?: string; avatar_url?: string };
      };
    }>(
      this.f,
      `${API}/user/info/?fields=open_id,display_name,username,avatar_url`,
      'Reading the TikTok account',
      { headers: this.auth(accessToken) },
    );
    const u = data.data?.user;
    if (!u) throw new PlatformError('UNKNOWN', 'TikTok returned no account');
    return {
      remoteId: u.open_id,
      displayName: u.display_name,
      handle: u.username ?? null,
      accountType: 'creator',
      avatarUrl: u.avatar_url ?? null,
    };
  }

  async revoke(accessToken: string) {
    await request(this.f, `${API}/oauth/revoke/`, 'Revoking TikTok access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({
        client_key: this.clientKey,
        client_secret: this.clientSecret,
        token: accessToken,
      }),
    });
  }

  /** Required before every post: allowed privacy levels and the creator's maximum length. */
  async limits(ctx: PublishContext): Promise<AccountLimits> {
    const { data } = await request<{
      data?: { privacy_level_options?: string[]; max_video_post_duration_sec?: number };
    }>(this.f, `${API}/post/publish/creator_info/query/`, 'Reading TikTok posting options', {
      method: 'POST',
      headers: { ...this.auth(ctx.accessToken), 'Content-Type': 'application/json; charset=UTF-8' },
    }).catch((err: unknown) => {
      if (err instanceof PlatformError && err.kind === 'RATE_LIMIT')
        return {
          data: { data: undefined },
          blocked: 'This creator cannot post more right now (daily cap)',
        };
      throw err;
    });
    const d = data.data;
    return {
      privacy: d?.privacy_level_options ?? [],
      maxDurationSec: d?.max_video_post_duration_sec ?? null,
      canPost: !!d,
      reason: d ? null : 'TikTok is not accepting posts from this account right now',
    };
  }

  async upload(ctx: PublishContext, file: VideoFile, meta: PublishMetadata): Promise<UploadResult> {
    // TikTok keeps the publish id, so reconciliation needs no marker.
    if (!meta.privacy) throw new PlatformError('INVALID', 'Choose who can see the TikTok post');
    const count = Math.max(1, Math.floor(file.sizeBytes / CHUNK));
    const chunk = count === 1 ? file.sizeBytes : CHUNK;
    const init = await request<{ data: { publish_id: string; upload_url: string } }>(
      this.f,
      `${API}/post/publish/video/init/`,
      'Starting the TikTok upload',
      {
        method: 'POST',
        headers: {
          ...this.auth(ctx.accessToken),
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify({
          post_info: {
            title: captionWithTags(meta.caption, meta.hashtags).slice(0, 2200),
            privacy_level: meta.privacy,
            disable_comment: false,
            disable_duet: false,
            disable_stitch: false,
            is_aigc: meta.aiGenerated,
            ...(meta.coverTimeSec !== null
              ? { video_cover_timestamp_ms: Math.round(meta.coverTimeSec * 1000) }
              : {}),
          },
          source_info: {
            source: 'FILE_UPLOAD',
            video_size: file.sizeBytes,
            chunk_size: chunk,
            total_chunk_count: count,
          },
        }),
      },
    );
    const bytes = await readFile(file.path);
    for (let i = 0; i < count; i++) {
      const start = i * chunk;
      const end = i === count - 1 ? bytes.byteLength : start + chunk;
      await request(this.f, init.data.data.upload_url, 'Uploading to TikTok', {
        method: 'PUT',
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Range': `bytes ${String(start)}-${String(end - 1)}/${String(bytes.byteLength)}`,
        },
        body: bytes.subarray(start, end),
        timeoutMs: 10 * 60_000,
      });
    }
    return { remoteId: init.data.data.publish_id };
  }

  /**
   * Views, likes and comments from the Display API. It needs the video.list scope; without it
   * (the default app setup) the counts stay empty rather than failing.
   */
  async stats(ctx: PublishContext, id: string): Promise<PostStats> {
    try {
      const { data } = await request<{
        data?: { videos?: { view_count?: number; like_count?: number; comment_count?: number }[] };
      }>(
        this.f,
        `${API}/video/query/?fields=id,view_count,like_count,comment_count`,
        'Reading TikTok views',
        {
          method: 'POST',
          headers: {
            ...this.auth(ctx.accessToken),
            'Content-Type': 'application/json; charset=UTF-8',
          },
          body: JSON.stringify({ filters: { video_ids: [id] } }),
        },
      );
      const v = data.data?.videos?.[0];
      return {
        views: num(v?.view_count),
        likes: num(v?.like_count),
        comments: num(v?.comment_count),
      };
    } catch (err) {
      if (err instanceof PlatformError && (err.kind === 'PERMISSION' || err.kind === 'AUTH'))
        return { views: null, likes: null, comments: null };
      throw err;
    }
  }

  async status(ctx: PublishContext, publishId: string): Promise<RemoteStatus> {
    const { data } = await request<{
      data?: {
        status: string;
        fail_reason?: string;
        publicaly_available_post_id?: (string | number)[];
      };
    }>(this.f, `${API}/post/publish/status/fetch/`, 'Checking the TikTok post', {
      method: 'POST',
      headers: { ...this.auth(ctx.accessToken), 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ publish_id: publishId }),
    });
    const s = data.data?.status;
    if (s === 'PUBLISH_COMPLETE') {
      const id = data.data?.publicaly_available_post_id?.[0];
      const url =
        id && ctx.account.handle
          ? `https://www.tiktok.com/@${ctx.account.handle}/video/${String(id)}`
          : null;
      return { state: 'PUBLISHED', remotePostId: id ? String(id) : null, url };
    }
    if (s === 'FAILED')
      return {
        state: 'FAILED',
        error: `TikTok rejected the post: ${data.data?.fail_reason ?? 'unknown reason'}`,
      };
    return { state: 'PROCESSING' };
  }

  /** TikTok keeps posts by publish id; without one there is nothing to look up. */
  find() {
    return Promise.resolve(null);
  }
}
