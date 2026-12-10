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

const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const REVOKE = 'https://oauth2.googleapis.com/revoke';
const API = 'https://www.googleapis.com/youtube/v3';
const UPLOAD = 'https://www.googleapis.com/upload/youtube/v3';

interface GoogleToken {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}

/** YouTube Data API v3 with Google OAuth (offline access, PKCE). */
export class YouTubeAdapter implements SocialAdapter {
  readonly platform = 'YOUTUBE' as const;
  readonly mode = 'live' as const;
  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly f: Fetch = fetch,
  ) {}

  authorizeUrl(p: { state: string; codeChallenge: string; redirectUri: string }) {
    const q = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: p.redirectUri,
      response_type: 'code',
      scope: PLATFORM_INFO.YOUTUBE.requiredScopes.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state: p.state,
      code_challenge: p.codeChallenge,
      code_challenge_method: 'S256',
    });
    return `${AUTH}?${q.toString()}`;
  }

  private toTokens(t: GoogleToken, previousRefresh: string | null = null): TokenSet {
    return {
      accessToken: t.access_token,
      refreshToken: t.refresh_token ?? previousRefresh,
      expiresAt: expiresIn(t.expires_in),
      refreshExpiresAt: null,
      scopes: (t.scope ?? '').split(' ').filter(Boolean),
    };
  }

  async exchangeCode(p: { code: string; codeVerifier: string; redirectUri: string }) {
    const { data } = await request<GoogleToken>(this.f, TOKEN, 'Connecting YouTube', {
      method: 'POST',
      body: form({
        code: p.code,
        client_id: this.clientId,
        client_secret: this.clientSecret,
        redirect_uri: p.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: p.codeVerifier,
      }),
    });
    return this.toTokens(data);
  }

  async refresh(p: { refreshToken: string | null; accessToken: string }) {
    if (!p.refreshToken)
      throw new PlatformError('AUTH', 'YouTube did not grant offline access; reconnect');
    const { data } = await request<GoogleToken>(this.f, TOKEN, 'Refreshing YouTube access', {
      method: 'POST',
      body: form({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        refresh_token: p.refreshToken,
        grant_type: 'refresh_token',
      }),
    }).catch((err: unknown) => {
      // invalid_grant: the user revoked access or the refresh token expired.
      if (err instanceof PlatformError && err.kind === 'INVALID')
        throw new PlatformError('AUTH', 'YouTube access was revoked or expired; reconnect');
      throw err;
    });
    return this.toTokens(data, p.refreshToken);
  }

  private auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async account(accessToken: string): Promise<RemoteAccount> {
    const { data } = await request<{
      items?: {
        id: string;
        snippet: { title: string; customUrl?: string; thumbnails?: { default?: { url: string } } };
      }[];
    }>(this.f, `${API}/channels?part=snippet&mine=true`, 'Reading the YouTube channel', {
      headers: this.auth(accessToken),
    });
    const ch = data.items?.[0];
    if (!ch) throw new PlatformError('PERMISSION', 'This Google account has no YouTube channel');
    return {
      remoteId: ch.id,
      displayName: ch.snippet.title,
      handle: ch.snippet.customUrl ?? null,
      accountType: 'channel',
      avatarUrl: ch.snippet.thumbnails?.default?.url ?? null,
    };
  }

  async revoke(accessToken: string) {
    await request(
      this.f,
      `${REVOKE}?${form({ token: accessToken }).toString()}`,
      'Revoking YouTube access',
      {
        method: 'POST',
      },
    );
  }

  limits(): Promise<AccountLimits> {
    return Promise.resolve({ privacy: null, maxDurationSec: null, canPost: true, reason: null });
  }

  async upload(
    ctx: PublishContext,
    file: VideoFile,
    meta: PublishMetadata,
    marker: string,
  ): Promise<UploadResult> {
    const body = {
      snippet: {
        title: meta.title,
        description: captionWithTags(meta.caption, meta.hashtags),
        tags: [...meta.hashtags.map((h) => h.replace(/^#/, '')), marker],
        categoryId: '22',
      },
      status: {
        // YouTube can only schedule private uploads; it makes them public at publishAt.
        privacyStatus: meta.publishAt ? 'private' : (meta.privacy ?? 'private'),
        ...(meta.publishAt ? { publishAt: meta.publishAt.toISOString() } : {}),
        selfDeclaredMadeForKids: meta.madeForKids,
        containsSyntheticMedia: meta.aiGenerated,
      },
    };
    const start = await request(
      this.f,
      `${UPLOAD}/videos?uploadType=resumable&part=snippet,status`,
      'Starting the YouTube upload',
      {
        method: 'POST',
        headers: {
          ...this.auth(ctx.accessToken),
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': 'video/mp4',
          'X-Upload-Content-Length': String(file.sizeBytes),
        },
        body: JSON.stringify(body),
      },
    );
    const location = start.headers.get('location');
    if (!location)
      throw new PlatformError('UNAVAILABLE', 'YouTube did not return an upload address');
    const bytes = await readFile(file.path);
    const { data } = await request<{ id: string }>(this.f, location, 'Uploading to YouTube', {
      method: 'PUT',
      headers: { 'Content-Type': 'video/mp4' },
      body: bytes,
      timeoutMs: 30 * 60_000,
    });
    if (meta.thumbnail) {
      // Custom thumbnails need a verified channel; a failure here does not fail the post.
      await request(
        this.f,
        `${UPLOAD}/thumbnails/set?videoId=${encodeURIComponent(data.id)}`,
        'Setting the thumbnail',
        {
          method: 'POST',
          headers: { ...this.auth(ctx.accessToken), 'Content-Type': meta.thumbnail.mimeType },
          body: meta.thumbnail.bytes,
        },
      ).catch(() => undefined);
    }
    return { remoteId: data.id };
  }

  /** Views, likes and comments (youtube.readonly, already granted). */
  async stats(ctx: PublishContext, id: string): Promise<PostStats> {
    const { data } = await request<{
      items?: { statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } }[];
    }>(
      this.f,
      `${API}/videos?part=statistics&id=${encodeURIComponent(id)}`,
      'Reading YouTube views',
      { headers: this.auth(ctx.accessToken) },
    );
    const st = data.items?.[0]?.statistics;
    return {
      views: num(st?.viewCount),
      likes: num(st?.likeCount),
      comments: num(st?.commentCount),
    };
  }

  async status(ctx: PublishContext, remoteId: string): Promise<RemoteStatus> {
    const { data } = await request<{
      items?: {
        id: string;
        status: { uploadStatus: string; failureReason?: string; rejectionReason?: string };
      }[];
    }>(
      this.f,
      `${API}/videos?part=status&id=${encodeURIComponent(remoteId)}`,
      'Checking the YouTube upload',
      {
        headers: this.auth(ctx.accessToken),
      },
    );
    const v = data.items?.[0];
    if (!v) return { state: 'FAILED', error: 'The video is no longer on YouTube' };
    const url = `https://www.youtube.com/watch?v=${v.id}`;
    switch (v.status.uploadStatus) {
      case 'processed':
        return { state: 'PUBLISHED', remotePostId: v.id, url };
      case 'uploaded':
        return { state: 'PROCESSING', remotePostId: v.id, url };
      default:
        return {
          state: 'FAILED',
          remotePostId: v.id,
          url,
          error: `YouTube ${v.status.uploadStatus}: ${v.status.failureReason ?? v.status.rejectionReason ?? 'unknown reason'}`,
        };
    }
  }

  async find(
    ctx: PublishContext,
    ref: { marker: string; caption: string },
    since: Date,
  ): Promise<RemoteStatus | null> {
    const ch = await request<{
      items?: { contentDetails: { relatedPlaylists: { uploads: string } } }[];
    }>(this.f, `${API}/channels?part=contentDetails&mine=true`, 'Reading YouTube uploads', {
      headers: this.auth(ctx.accessToken),
    });
    const uploads = ch.data.items?.[0]?.contentDetails.relatedPlaylists.uploads;
    if (!uploads) return null;
    const list = await request<{
      items?: { contentDetails: { videoId: string; videoPublishedAt?: string } }[];
    }>(
      this.f,
      `${API}/playlistItems?part=contentDetails&maxResults=25&playlistId=${encodeURIComponent(uploads)}`,
      'Reading YouTube uploads',
      { headers: this.auth(ctx.accessToken) },
    );
    const ids = (list.data.items ?? []).map((i) => i.contentDetails.videoId);
    if (!ids.length) return null;
    const vids = await request<{
      items?: { id: string; snippet: { tags?: string[]; publishedAt: string } }[];
    }>(
      this.f,
      `${API}/videos?part=snippet&id=${ids.map(encodeURIComponent).join(',')}`,
      'Reading YouTube uploads',
      { headers: this.auth(ctx.accessToken) },
    );
    const hit = (vids.data.items ?? []).find(
      (v) => v.snippet.tags?.includes(ref.marker) && new Date(v.snippet.publishedAt) >= since,
    );
    return hit ? this.status(ctx, hit.id) : null;
  }
}
