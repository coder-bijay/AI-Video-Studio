import { createHash, randomBytes } from 'node:crypto';
import type { Platform } from '@avs/shared-types';

/* ------------------------------ Contracts ------------------------------ */

export interface PublishRequest {
  videoUrl: string;
  title: string;
  description: string;
  hashtags: string[];
  privacy: 'public' | 'unlisted' | 'private';
  scheduledAt?: Date;
  idempotencyKey: string;
}

export interface PublishResult {
  remoteId: string;
  url?: string;
  status: 'PUBLISHED' | 'SCHEDULED' | 'PROCESSING';
}

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
  scopes: string[];
  remoteAccountId: string;
  displayName: string;
}

/** What a platform accepts as a custom thumbnail. `supported: false` hides the picker. */
export interface ThumbnailSpec {
  supported: boolean;
  mimeTypes: string[];
  maxBytes: number;
  notes: string[];
}

export interface PlatformCapabilities {
  platform: Platform;
  configured: boolean;
  supportsScheduling: boolean;
  thumbnail: ThumbnailSpec;
  requiredScopes: string[];
  requirements: string[];
}

export interface PlatformAdapter {
  readonly platform: Platform;
  capabilities(): PlatformCapabilities;
  authorizeUrl(state: string, codeChallenge: string, redirectUri: string): string;
  exchangeCode(code: string, codeVerifier: string, redirectUri: string): Promise<TokenSet>;
  refresh(refreshToken: string): Promise<Pick<TokenSet, 'accessToken' | 'expiresAt' | 'refreshToken'>>;
  /** Look up an existing post by idempotency key to avoid duplicate posts on retry. */
  reconcile(accessToken: string, idempotencyKey: string): Promise<PublishResult | null>;
  publish(accessToken: string, req: PublishRequest): Promise<PublishResult>;
  /** Poll processing state of an upload. */
  status(accessToken: string, remoteId: string): Promise<PublishResult>;
  /** Sets (or replaces) the custom thumbnail of an uploaded post. Replacing is idempotent. */
  setThumbnail?(accessToken: string, remoteId: string, image: { data: Buffer; mimeType: string }): Promise<void>;
}

/* ------------------------------- Helpers ------------------------------- */

/** Deterministic key: same video revision + platform + account ⇒ same key. */
export function idempotencyKey(videoId: string, revision: number, platform: Platform, accountId: string) {
  return createHash('sha256').update(`${videoId}:${revision}:${platform}:${accountId}`).digest('hex').slice(0, 32);
}

export function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge, state: randomBytes(24).toString('base64url') };
}

export class PlatformNotReadyError extends Error {}

const NO_THUMBNAIL: ThumbnailSpec = { supported: false, mimeTypes: [], maxBytes: 0, notes: [] };

/**
 * Checks a media-library asset against a platform's thumbnail rules before a publish
 * job is accepted. Returns human-readable problems; empty means acceptable.
 */
export function checkThumbnail(spec: ThumbnailSpec, asset: { type: string; mimeType: string; size: number; confirmed: boolean }): string[] {
  if (!spec.supported) return ['This platform does not accept custom thumbnails through its API'];
  const issues: string[] = [];
  if (!asset.confirmed) issues.push('The image upload was never completed');
  if (asset.type !== 'IMAGE' && asset.type !== 'THUMBNAIL') issues.push('Thumbnail must be an image');
  if (!spec.mimeTypes.includes(asset.mimeType))
    issues.push(`Thumbnail must be ${spec.mimeTypes.map((m) => m.replace('image/', '').toUpperCase()).join(' or ')}`);
  if (asset.size > spec.maxBytes) issues.push(`Thumbnail must be at most ${Math.round(spec.maxBytes / 1024 / 1024)} MB`);
  return issues;
}

/** Turns a YouTube thumbnail error into something a user can act on. */
export function explainYouTubeThumbnailError(status: number, body: string): string {
  if (status === 403 && /permission|forbidden/i.test(body)) {
    return 'YouTube refused the custom thumbnail: the channel must be verified (phone verification) to use custom thumbnails';
  }
  if (status === 413 || /too ?large|mediaBodyTooLarge/i.test(body)) return 'YouTube refused the thumbnail: the image is larger than 2 MB';
  if (status === 400 && /invalidImage|image/i.test(body)) return 'YouTube refused the thumbnail: the image could not be processed';
  if (status === 404) return 'YouTube could not find the uploaded video to attach the thumbnail to';
  return `YouTube thumbnail upload failed (${status})`;
}

/* ---------------------------- YouTube adapter --------------------------- */

const YT_SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];

/** Google hosts the YouTube adapter talks to. */
export interface GoogleEndpoints {
  accounts: string;
  oauth: string;
  api: string;
}
export const GOOGLE_ENDPOINTS: GoogleEndpoints = {
  accounts: 'https://accounts.google.com',
  oauth: 'https://oauth2.googleapis.com',
  api: 'https://www.googleapis.com',
};

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Local end-to-end tests point the real adapter at a fake Google on this machine
 * (YOUTUBE_FAKE_BASE_URL). Tokens are sent wherever this points, so it is refused in
 * production and accepted only for a loopback http(s) URL.
 */
export function googleEndpoints(env: { YOUTUBE_FAKE_BASE_URL?: string; NODE_ENV?: string }): GoogleEndpoints {
  const raw = env.YOUTUBE_FAKE_BASE_URL;
  if (!raw) return GOOGLE_ENDPOINTS;
  if (env.NODE_ENV === 'production') throw new Error('YOUTUBE_FAKE_BASE_URL must not be set in production');
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('YOUTUBE_FAKE_BASE_URL is not a valid URL');
  }
  if (!/^https?:$/.test(u.protocol) || !LOOPBACK.has(u.hostname)) throw new Error('YOUTUBE_FAKE_BASE_URL must be a loopback http(s) URL');
  const base = u.origin;
  return { accounts: base, oauth: base, api: base };
}

export class YouTubeAdapter implements PlatformAdapter {
  readonly platform = 'YOUTUBE' as const;
  constructor(
    private readonly clientId = '',
    private readonly clientSecret = '',
    private readonly hosts: GoogleEndpoints = GOOGLE_ENDPOINTS,
  ) {}

  capabilities(): PlatformCapabilities {
    return {
      platform: 'YOUTUBE',
      configured: Boolean(this.clientId && this.clientSecret),
      supportsScheduling: true,
      thumbnail: {
        supported: true,
        mimeTypes: ['image/jpeg', 'image/png'],
        maxBytes: 2 * 1024 * 1024,
        notes: ['1280×720 (16:9) is recommended', 'Needs a verified channel', 'Shorts may still show a frame from the video in the Shorts feed'],
      },
      requiredScopes: YT_SCOPES,
      requirements: [
        'Google Cloud project with YouTube Data API v3 enabled',
        'OAuth consent screen; unverified apps upload as private only',
        'Daily quota: each upload costs ~1,600 units',
      ],
    };
  }

  authorizeUrl(state: string, challenge: string, redirectUri: string) {
    const q = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: YT_SCOPES.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    return `${this.hosts.accounts}/o/oauth2/v2/auth?${q}`;
  }

  private async token(body: Record<string, string>) {
    const res = await fetch(`${this.hosts.oauth}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.clientId, client_secret: this.clientSecret, ...body }),
    });
    if (!res.ok) throw new Error(`Google token endpoint returned ${res.status}`);
    return (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number; scope: string };
  }

  async exchangeCode(code: string, verifier: string, redirectUri: string): Promise<TokenSet> {
    const t = await this.token({ code, code_verifier: verifier, redirect_uri: redirectUri, grant_type: 'authorization_code' });
    const me = await fetch(`${this.hosts.api}/youtube/v3/channels?part=snippet&mine=true`, { headers: { authorization: `Bearer ${t.access_token}` } });
    const data = (await me.json()) as { items?: { id: string; snippet: { title: string } }[] };
    const ch = data.items?.[0];
    if (!ch) throw new Error('No YouTube channel found for this Google account');
    return {
      accessToken: t.access_token,
      refreshToken: t.refresh_token,
      expiresAt: new Date(Date.now() + t.expires_in * 1000),
      scopes: t.scope.split(' '),
      remoteAccountId: ch.id,
      displayName: ch.snippet.title,
    };
  }

  async refresh(refreshToken: string) {
    const t = await this.token({ refresh_token: refreshToken, grant_type: 'refresh_token' });
    return { accessToken: t.access_token, expiresAt: new Date(Date.now() + t.expires_in * 1000), refreshToken: t.refresh_token };
  }

  async reconcile(accessToken: string, key: string): Promise<PublishResult | null> {
    // We tag uploads with the idempotency key; search our own recent uploads for it.
    const res = await fetch(`${this.hosts.api}/youtube/v3/search?part=snippet&forMine=true&type=video&maxResults=25&q=${encodeURIComponent(key)}`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { items?: { id: { videoId: string } }[] };
    const id = data.items?.[0]?.id.videoId;
    return id ? { remoteId: id, url: `https://youtube.com/shorts/${id}`, status: 'PROCESSING' } : null;
  }

  async publish(accessToken: string, req: PublishRequest): Promise<PublishResult> {
    const video = await fetch(req.videoUrl);
    if (!video.ok || !video.body) throw new Error('Could not read rendered video from storage');
    const meta = {
      snippet: { title: req.title, description: `${req.description}\n\n${req.hashtags.join(' ')}`.trim(), tags: [`avs-${req.idempotencyKey}`] },
      status: {
        privacyStatus: req.scheduledAt ? 'private' : req.privacy,
        ...(req.scheduledAt ? { publishAt: req.scheduledAt.toISOString() } : {}),
        selfDeclaredMadeForKids: false,
      },
    };
    const init = await fetch(`${this.hosts.api}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', 'x-upload-content-type': 'video/mp4' },
      body: JSON.stringify(meta),
    });
    const location = init.headers.get('location');
    if (!init.ok || !location) throw new Error(`YouTube upload init failed (${init.status})`);
    const up = await fetch(location, { method: 'PUT', headers: { 'content-type': 'video/mp4' }, body: Buffer.from(await video.arrayBuffer()) });
    if (!up.ok) throw new Error(`YouTube upload failed (${up.status})`);
    const { id } = (await up.json()) as { id: string };
    return { remoteId: id, url: `https://youtube.com/shorts/${id}`, status: req.scheduledAt ? 'SCHEDULED' : 'PROCESSING' };
  }

  async status(accessToken: string, remoteId: string): Promise<PublishResult> {
    const res = await fetch(`${this.hosts.api}/youtube/v3/videos?part=status,processingDetails&id=${remoteId}`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    const data = (await res.json()) as { items?: { status: { uploadStatus: string } }[] };
    const s = data.items?.[0]?.status.uploadStatus;
    return { remoteId, url: `https://youtube.com/shorts/${remoteId}`, status: s === 'processed' ? 'PUBLISHED' : 'PROCESSING' };
  }

  async setThumbnail(accessToken: string, remoteId: string, image: { data: Buffer; mimeType: string }) {
    const res = await fetch(`${this.hosts.api}/upload/youtube/v3/thumbnails/set?uploadType=media&videoId=${encodeURIComponent(remoteId)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': image.mimeType },
      body: new Uint8Array(image.data),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(explainYouTubeThumbnailError(res.status, await res.text().catch(() => '')));
  }
}

/* --------------- Instagram / TikTok: gated on app review --------------- */

class ReviewGatedAdapter implements PlatformAdapter {
  constructor(
    readonly platform: Platform,
    private readonly configured: boolean,
    private readonly reqs: string[],
    private readonly scopes: string[],
  ) {}
  capabilities(): PlatformCapabilities {
    return {
      platform: this.platform,
      configured: this.configured,
      supportsScheduling: false,
      thumbnail: NO_THUMBNAIL,
      requiredScopes: this.scopes,
      requirements: this.reqs,
    };
  }
  private notReady(): never {
    throw new PlatformNotReadyError(`${this.platform} publishing requires completed app review before it can be enabled`);
  }
  authorizeUrl(): string {
    return this.notReady();
  }
  async exchangeCode(): Promise<TokenSet> {
    return this.notReady();
  }
  async refresh(): Promise<Pick<TokenSet, 'accessToken'>> {
    return this.notReady();
  }
  async reconcile() {
    return null;
  }
  async publish(): Promise<PublishResult> {
    return this.notReady();
  }
  async status(): Promise<PublishResult> {
    return this.notReady();
  }
}

/** Platform credentials as @avs/config provides them (also accepts process.env). */
export interface AdapterEnv {
  NODE_ENV?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  INSTAGRAM_CLIENT_ID?: string;
  INSTAGRAM_CLIENT_SECRET?: string;
  TIKTOK_CLIENT_KEY?: string;
  TIKTOK_CLIENT_SECRET?: string;
  YOUTUBE_FAKE_BASE_URL?: string;
}

export function createAdapters(env: AdapterEnv): Record<Platform, PlatformAdapter> {
  return {
    YOUTUBE: new YouTubeAdapter(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, googleEndpoints(env)),
    INSTAGRAM: new ReviewGatedAdapter(
      'INSTAGRAM',
      Boolean(env.INSTAGRAM_CLIENT_ID),
      [
        'Instagram professional (Business/Creator) account linked to a Facebook Page',
        'Meta app review for instagram_content_publish',
        'Video must be reachable by a public URL during container creation',
      ],
      ['instagram_basic', 'instagram_content_publish'],
    ),
    TIKTOK: new ReviewGatedAdapter(
      'TIKTOK',
      Boolean(env.TIKTOK_CLIENT_KEY),
      ['TikTok Content Posting API access approved', 'Unaudited apps can only post privately (SELF_ONLY)'],
      ['video.publish', 'user.info.basic'],
    ),
  };
}
export * from './credits';
export * from './hashtags';
