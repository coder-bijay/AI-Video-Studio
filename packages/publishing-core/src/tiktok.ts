import { NO_THUMBNAIL, readJson, type PlatformAdapter, type PlatformCapabilities, type PublishRequest, type PublishResult, type TokenSet } from './types';

/**
 * TikTok Content Posting API (direct post, file upload). Until TikTok audits the app,
 * it can only post privately (SELF_ONLY) and only to accounts added as sandbox/target users.
 */
export interface TikTokEndpoints {
  auth: string;
  api: string;
}

export const TIKTOK_ENDPOINTS: TikTokEndpoints = { auth: 'https://www.tiktok.com', api: 'https://open.tiktokapis.com' };

const SCOPES = ['user.info.basic', 'video.publish'];
const MB = 1024 * 1024;
/** TikTok accepts a single chunk up to 64 MB; larger files go in 10 MB chunks (the last one takes the rest). */
const SINGLE_CHUNK_MAX = 64 * MB;
const CHUNK = 10 * MB;

type Envelope<T> = { data?: T; error?: { code?: string; message?: string } };
type Token = { access_token: string; expires_in: number; open_id: string; refresh_token?: string; scope?: string; error?: string; error_description?: string };

/** Byte ranges for TikTok's chunked upload. Exported for tests. */
export function tiktokChunks(size: number): { chunkSize: number; ranges: [number, number][] } {
  if (size <= 0) throw new Error('The rendered video is empty');
  if (size <= SINGLE_CHUNK_MAX) return { chunkSize: size, ranges: [[0, size - 1]] };
  const count = Math.floor(size / CHUNK);
  const ranges: [number, number][] = [];
  for (let i = 0; i < count; i++) ranges.push([i * CHUNK, i === count - 1 ? size - 1 : (i + 1) * CHUNK - 1]);
  return { chunkSize: CHUNK, ranges };
}

export class TikTokAdapter implements PlatformAdapter {
  readonly platform = 'TIKTOK' as const;

  constructor(
    private readonly clientKey = '',
    private readonly clientSecret = '',
    private readonly hosts: TikTokEndpoints = TIKTOK_ENDPOINTS,
  ) {}

  capabilities(): PlatformCapabilities {
    return {
      platform: 'TIKTOK',
      configured: Boolean(this.clientKey && this.clientSecret),
      supportsScheduling: false,
      privacyOptions: ['public', 'private'],
      thumbnail: NO_THUMBNAIL,
      requiredScopes: SCOPES,
      requirements: [
        'TikTok developer app with Login Kit and Content Posting API (Direct Post) added',
        'Until TikTok audits the app, posts can only be private (only you can see them)',
        'Redirect URLs must be https, so connect from the hosted site, not localhost',
      ],
      setup: {
        consoleUrl: 'https://developers.tiktok.com/apps/',
        idLabel: 'Client key',
        secretLabel: 'Client secret',
        httpsOnly: true,
        steps: [
          'Create an app at developers.tiktok.com → Manage apps → Connect an app.',
          'Add the products "Login Kit" and "Content Posting API" and turn on "Direct Post".',
          'In Login Kit, add the redirect URL shown here. Request the scopes user.info.basic and video.publish.',
          'For testing before review, open Sandbox, create a sandbox and add your TikTok account as a target user.',
          'Copy the Client key and Client secret into the fields below.',
          'To post publicly, submit the app for TikTok audit; until then choose Private when posting.',
        ],
      },
    };
  }

  authorizeUrl(state: string, _challenge: string, redirectUri: string) {
    const q = new URLSearchParams({ client_key: this.clientKey, scope: SCOPES.join(','), response_type: 'code', redirect_uri: redirectUri, state });
    return `${this.hosts.auth}/v2/auth/authorize/?${q}`;
  }

  private async token(form: Record<string, string>, what: string) {
    const res = await fetch(`${this.hosts.api}/v2/oauth/token/`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_key: this.clientKey, client_secret: this.clientSecret, ...form }),
      signal: AbortSignal.timeout(30_000),
    });
    const t = await readJson<Token>(res, what);
    if (t.error || !t.access_token) throw new Error(`${what} failed${t.error_description ? `: ${t.error_description}` : ''}`);
    return t;
  }

  async exchangeCode(code: string, _verifier: string, redirectUri: string): Promise<TokenSet> {
    const t = await this.token({ code, grant_type: 'authorization_code', redirect_uri: redirectUri }, 'TikTok sign-in');
    const info = await this.call<{ user?: { open_id: string; display_name?: string } }>(
      'GET',
      '/v2/user/info/?fields=open_id,display_name',
      t.access_token,
      undefined,
      'TikTok profile lookup',
    );
    return {
      accessToken: t.access_token,
      refreshToken: t.refresh_token,
      expiresAt: new Date(Date.now() + t.expires_in * 1000),
      scopes: t.scope ? t.scope.split(',') : SCOPES,
      remoteAccountId: t.open_id,
      displayName: info.user?.display_name || 'TikTok account',
    };
  }

  async refresh(refreshToken: string) {
    const t = await this.token({ grant_type: 'refresh_token', refresh_token: refreshToken }, 'TikTok token refresh');
    return { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: new Date(Date.now() + t.expires_in * 1000) };
  }

  async reconcile(): Promise<PublishResult | null> {
    return null;
  }

  async publish(accessToken: string, req: PublishRequest): Promise<PublishResult> {
    const level = req.privacy === 'public' ? 'PUBLIC_TO_EVERYONE' : req.privacy === 'private' ? 'SELF_ONLY' : null;
    if (!level) throw new Error('TikTok has no unlisted posts; choose Public or Private');
    const creator = await this.call<{ privacy_level_options?: string[] }>(
      'POST',
      '/v2/post/publish/creator_info/query/',
      accessToken,
      {},
      'TikTok account check',
    );
    if (creator.privacy_level_options && !creator.privacy_level_options.includes(level)) {
      throw new Error(
        level === 'PUBLIC_TO_EVERYONE'
          ? 'This TikTok app can only post privately until TikTok audits it; choose Private'
          : `TikTok does not allow ${level} for this account`,
      );
    }

    const file = await fetch(req.videoUrl);
    if (!file.ok) throw new Error('Could not read rendered video from storage');
    const video = Buffer.from(await file.arrayBuffer());
    const { chunkSize, ranges } = tiktokChunks(video.length);
    const caption = [req.description, req.hashtags.join(' ')].filter(Boolean).join('\n\n').slice(0, 2200);
    const init = await this.call<{ publish_id: string; upload_url: string }>(
      'POST',
      '/v2/post/publish/video/init/',
      accessToken,
      {
        post_info: { title: caption, privacy_level: level, disable_comment: false, disable_duet: false, disable_stitch: false },
        source_info: { source: 'FILE_UPLOAD', video_size: video.length, chunk_size: chunkSize, total_chunk_count: ranges.length },
      },
      'TikTok upload start',
    );
    for (const [start, end] of ranges) {
      const up = await fetch(init.upload_url, {
        method: 'PUT',
        headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${start}-${end}/${video.length}` },
        body: new Uint8Array(video.subarray(start, end + 1)),
        signal: AbortSignal.timeout(300_000),
      });
      if (!up.ok) throw new Error(`TikTok upload failed (${up.status})`);
    }
    return { remoteId: init.publish_id, status: 'PROCESSING' };
  }

  async status(accessToken: string, remoteId: string): Promise<PublishResult> {
    const s = await this.call<{ status: string; fail_reason?: string; publicaly_available_post_id?: (string | number)[] }>(
      'POST',
      '/v2/post/publish/status/fetch/',
      accessToken,
      { publish_id: remoteId },
      'TikTok status check',
    );
    if (s.status === 'FAILED') throw new Error(`TikTok rejected the post${s.fail_reason ? `: ${s.fail_reason}` : ''}`);
    const postId = s.publicaly_available_post_id?.[0];
    return {
      remoteId,
      url: postId ? `https://www.tiktok.com/video/${postId}` : undefined,
      status: s.status === 'PUBLISH_COMPLETE' ? 'PUBLISHED' : 'PROCESSING',
    };
  }

  private async call<T>(method: 'GET' | 'POST', path: string, accessToken: string, body: unknown, what: string): Promise<T> {
    const res = await fetch(`${this.hosts.api}${path}`, {
      method,
      headers: { authorization: `Bearer ${accessToken}`, ...(body === undefined ? {} : { 'content-type': 'application/json; charset=UTF-8' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
    const env = await readJson<Envelope<T>>(res, what);
    if (env.error?.code && env.error.code !== 'ok') throw new Error(`${what} failed: ${env.error.message || env.error.code}`);
    return (env.data ?? {}) as T;
  }
}
