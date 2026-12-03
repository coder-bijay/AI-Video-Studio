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

export interface PlatformCapabilities {
  platform: Platform;
  configured: boolean;
  supportsScheduling: boolean;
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

/* ---------------------------- YouTube adapter --------------------------- */

const YT_SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];

export class YouTubeAdapter implements PlatformAdapter {
  readonly platform = 'YOUTUBE' as const;
  constructor(
    private readonly clientId = '',
    private readonly clientSecret = '',
  ) {}

  capabilities(): PlatformCapabilities {
    return {
      platform: 'YOUTUBE',
      configured: Boolean(this.clientId && this.clientSecret),
      supportsScheduling: true,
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
    return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
  }

  private async token(body: Record<string, string>) {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.clientId, client_secret: this.clientSecret, ...body }),
    });
    if (!res.ok) throw new Error(`Google token endpoint returned ${res.status}`);
    return (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number; scope: string };
  }

  async exchangeCode(code: string, verifier: string, redirectUri: string): Promise<TokenSet> {
    const t = await this.token({ code, code_verifier: verifier, redirect_uri: redirectUri, grant_type: 'authorization_code' });
    const me = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: { authorization: `Bearer ${t.access_token}` } });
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
    const res = await fetch(`https://www.googleapis.com/youtube/v3/search?part=snippet&forMine=true&type=video&maxResults=25&q=${encodeURIComponent(key)}`, {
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
    const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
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
    const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=status,processingDetails&id=${remoteId}`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    const data = (await res.json()) as { items?: { status: { uploadStatus: string } }[] };
    const s = data.items?.[0]?.status.uploadStatus;
    return { remoteId, url: `https://youtube.com/shorts/${remoteId}`, status: s === 'processed' ? 'PUBLISHED' : 'PROCESSING' };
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
    return { platform: this.platform, configured: this.configured, supportsScheduling: false, requiredScopes: this.scopes, requirements: this.reqs };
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

export function createAdapters(env: Record<string, string | undefined>): Record<Platform, PlatformAdapter> {
  return {
    YOUTUBE: new YouTubeAdapter(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET),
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
