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
  type UploadResult,
  type VideoFile,
} from '../types.js';

const num = (v: unknown) =>
  v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v);

const AUTH = 'https://www.instagram.com/oauth/authorize';
const TOKEN = 'https://api.instagram.com/oauth/access_token';
const GRAPH = 'https://graph.instagram.com';
const V = 'v21.0';

/**
 * Instagram API with Instagram Login. Reels are published in two steps: a media container that
 * Instagram fills by downloading the video, then media_publish once the container is FINISHED.
 * `upload` returns the container id; `status` publishes it when ready.
 */
export class InstagramAdapter implements SocialAdapter {
  readonly platform = 'INSTAGRAM' as const;
  readonly mode = 'live' as const;
  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly f: Fetch = fetch,
  ) {}

  authorizeUrl(p: { state: string; redirectUri: string }) {
    const q = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: p.redirectUri,
      response_type: 'code',
      scope: PLATFORM_INFO.INSTAGRAM.requiredScopes.join(','),
      state: p.state,
    });
    return `${AUTH}?${q.toString()}`;
  }

  async exchangeCode(p: { code: string; redirectUri: string }) {
    const short = await request<{ access_token: string; permissions?: string[] | string }>(
      this.f,
      TOKEN,
      'Connecting Instagram',
      {
        method: 'POST',
        body: form({
          client_id: this.clientId,
          client_secret: this.clientSecret,
          grant_type: 'authorization_code',
          redirect_uri: p.redirectUri,
          code: p.code,
        }),
      },
    );
    // Swap the 1-hour token for a 60-day one.
    const long = await request<{ access_token: string; expires_in?: number }>(
      this.f,
      `${GRAPH}/access_token?${form({ grant_type: 'ig_exchange_token', client_secret: this.clientSecret, access_token: short.data.access_token }).toString()}`,
      'Connecting Instagram',
    );
    const perms = short.data.permissions;
    return {
      accessToken: long.data.access_token,
      refreshToken: null,
      expiresAt: expiresIn(long.data.expires_in),
      refreshExpiresAt: null,
      scopes: Array.isArray(perms) ? perms : (perms ?? '').split(',').filter(Boolean),
    };
  }

  /** Long-lived tokens refresh themselves (allowed once they are a day old and not expired). */
  async refresh(p: { accessToken: string }) {
    const { data } = await request<{
      access_token: string;
      expires_in?: number;
      permissions?: string;
    }>(
      this.f,
      `${GRAPH}/refresh_access_token?${form({ grant_type: 'ig_refresh_token', access_token: p.accessToken }).toString()}`,
      'Refreshing Instagram access',
    ).catch((err: unknown) => {
      if (err instanceof PlatformError && (err.kind === 'INVALID' || err.kind === 'PERMISSION'))
        throw new PlatformError('AUTH', 'Instagram access expired or was removed; reconnect');
      throw err;
    });
    return {
      accessToken: data.access_token,
      refreshToken: null,
      expiresAt: expiresIn(data.expires_in),
      refreshExpiresAt: null,
      scopes: [] as string[],
    };
  }

  async account(accessToken: string): Promise<RemoteAccount> {
    const { data } = await request<{
      user_id?: string;
      id: string;
      username: string;
      name?: string;
      account_type?: string;
      profile_picture_url?: string;
    }>(
      this.f,
      `${GRAPH}/${V}/me?${form({ fields: 'user_id,username,name,account_type,profile_picture_url', access_token: accessToken }).toString()}`,
      'Reading the Instagram account',
    );
    return {
      remoteId: data.user_id ?? data.id,
      displayName: data.name ?? data.username,
      handle: data.username,
      accountType: data.account_type ?? null,
      avatarUrl: data.profile_picture_url ?? null,
    };
  }

  /** Instagram has no token revocation endpoint; users remove the app in Instagram settings. */
  revoke() {
    return Promise.resolve();
  }

  async limits(ctx: PublishContext): Promise<AccountLimits> {
    const { data } = await request<{
      data?: { quota_usage: number; config?: { quota_total: number } }[];
    }>(
      this.f,
      `${GRAPH}/${V}/${encodeURIComponent(ctx.account.remoteId)}/content_publishing_limit?${form({ fields: 'quota_usage,config', access_token: ctx.accessToken }).toString()}`,
      'Reading the Instagram posting limit',
    );
    const q = data.data?.[0];
    const full = q?.config ? q.quota_usage >= q.config.quota_total : false;
    return {
      privacy: null,
      maxDurationSec: null,
      canPost: !full,
      reason: full ? 'This account reached its daily limit of API posts' : null,
    };
  }

  async upload(ctx: PublishContext, file: VideoFile, meta: PublishMetadata): Promise<UploadResult> {
    const params: Record<string, string> = {
      media_type: 'REELS',
      video_url: file.publicUrl,
      caption: captionWithTags(meta.caption, meta.hashtags),
      share_to_feed: 'true',
      access_token: ctx.accessToken,
    };
    if (meta.coverTimeSec !== null)
      params.thumb_offset = String(Math.round(meta.coverTimeSec * 1000));
    const { data } = await request<{ id: string }>(
      this.f,
      `${GRAPH}/${V}/${encodeURIComponent(ctx.account.remoteId)}/media`,
      'Sending the Reel to Instagram',
      { method: 'POST', body: form(params) },
    );
    return { remoteId: data.id };
  }

  /**
   * Likes and comments (instagram_business_basic). Views need the insights permission, which
   * this app does not ask for, so they stay empty.
   */
  async stats(ctx: PublishContext, id: string): Promise<PostStats> {
    const { data } = await request<{ like_count?: number; comments_count?: number }>(
      this.f,
      `${GRAPH}/${V}/${encodeURIComponent(id)}?${form({ fields: 'like_count,comments_count', access_token: ctx.accessToken }).toString()}`,
      'Reading Instagram likes',
    );
    return { views: null, likes: num(data.like_count), comments: num(data.comments_count) };
  }

  async status(ctx: PublishContext, containerId: string): Promise<RemoteStatus> {
    const c = await request<{ status_code?: string; status?: string }>(
      this.f,
      `${GRAPH}/${V}/${encodeURIComponent(containerId)}?${form({ fields: 'status_code,status', access_token: ctx.accessToken }).toString()}`,
      'Checking the Instagram upload',
    );
    const code = c.data.status_code;
    if (code === 'IN_PROGRESS') return { state: 'PROCESSING' };
    if (code === 'PUBLISHED') return { state: 'PUBLISHED' };
    if (code !== 'FINISHED')
      return {
        state: 'FAILED',
        error: `Instagram could not process the video (${code ?? 'unknown'}${c.data.status ? `: ${c.data.status}` : ''})`,
      };
    const pub = await request<{ id: string }>(
      this.f,
      `${GRAPH}/${V}/${encodeURIComponent(ctx.account.remoteId)}/media_publish`,
      'Publishing the Reel',
      { method: 'POST', body: form({ creation_id: containerId, access_token: ctx.accessToken }) },
    );
    const m = await request<{ permalink?: string }>(
      this.f,
      `${GRAPH}/${V}/${encodeURIComponent(pub.data.id)}?${form({ fields: 'permalink', access_token: ctx.accessToken }).toString()}`,
      'Reading the Reel',
    ).catch(() => ({ data: { permalink: undefined } }));
    return { state: 'PUBLISHED', remotePostId: pub.data.id, url: m.data.permalink ?? null };
  }

  /** Instagram has nowhere to hide a marker, so recent media are matched by their exact caption. */
  async find(
    ctx: PublishContext,
    ref: { marker: string; caption: string },
    since: Date,
  ): Promise<RemoteStatus | null> {
    const { data } = await request<{
      data?: { id: string; caption?: string; timestamp: string; permalink?: string }[];
    }>(
      this.f,
      `${GRAPH}/${V}/${encodeURIComponent(ctx.account.remoteId)}/media?${form({ fields: 'id,caption,timestamp,permalink', limit: '25', access_token: ctx.accessToken }).toString()}`,
      'Reading recent Instagram posts',
    );
    const hit = (data.data ?? []).find(
      (m) => (m.caption ?? '').trim() === ref.caption.trim() && new Date(m.timestamp) >= since,
    );
    return hit ? { state: 'PUBLISHED', remotePostId: hit.id, url: hit.permalink ?? null } : null;
  }
}
