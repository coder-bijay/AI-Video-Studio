import { NO_THUMBNAIL, readJson, type PlatformAdapter, type PlatformCapabilities, type PublishRequest, type PublishResult, type TokenSet } from './types';

/**
 * Instagram API with Instagram Login (Reels). Works for professional (Business or Creator)
 * accounts without a Facebook Page. Until Meta approves the app, only accounts added as
 * testers in the app dashboard can connect.
 *
 * Instagram fetches the video itself, so it needs a URL reachable from the internet
 * (a hosted bucket; a local MinIO is not). Instagram posts are always public.
 */
export interface InstagramEndpoints {
  /** Login dialog host. */
  auth: string;
  /** Short-lived token exchange host. */
  token: string;
  /** Graph API host. */
  graph: string;
}

export const INSTAGRAM_ENDPOINTS: InstagramEndpoints = {
  auth: 'https://www.instagram.com',
  token: 'https://api.instagram.com',
  graph: 'https://graph.instagram.com',
};

const VERSION = 'v22.0';
const SCOPES = ['instagram_business_basic', 'instagram_business_content_publish'];

export interface InstagramOptions {
  hosts?: InstagramEndpoints;
  /** Wait between container status checks (tests pass 0). */
  pollMs?: number;
  /** Status checks before giving up on a container that is still processing. */
  maxPolls?: number;
}

export class InstagramAdapter implements PlatformAdapter {
  readonly platform = 'INSTAGRAM' as const;
  private readonly hosts: InstagramEndpoints;
  private readonly pollMs: number;
  private readonly maxPolls: number;

  constructor(
    private readonly clientId = '',
    private readonly clientSecret = '',
    opts: InstagramOptions = {},
  ) {
    this.hosts = opts.hosts ?? INSTAGRAM_ENDPOINTS;
    this.pollMs = opts.pollMs ?? 10_000;
    this.maxPolls = opts.maxPolls ?? 30;
  }

  capabilities(): PlatformCapabilities {
    return {
      platform: 'INSTAGRAM',
      configured: Boolean(this.clientId && this.clientSecret),
      supportsScheduling: false,
      privacyOptions: ['public'],
      thumbnail: NO_THUMBNAIL,
      requiredScopes: SCOPES,
      requirements: [
        'Instagram professional account (Business or Creator)',
        'Until Meta approves the app, only Instagram accounts added as testers can connect',
        'Videos are fetched by Instagram from your storage, so storage must be reachable from the internet (not a local MinIO)',
        'Instagram posts are always public',
      ],
      setup: {
        consoleUrl: 'https://developers.facebook.com/apps/',
        idLabel: 'Instagram app ID',
        secretLabel: 'Instagram app secret',
        httpsOnly: true,
        steps: [
          'Create an app at developers.facebook.com → My Apps → Create app (use case: "Manage messaging & content on Instagram").',
          'Open Instagram → "API setup with Instagram login". Under "Set up Instagram business login", add the redirect URL shown here.',
          'Under "Generate access tokens", add your Instagram account (it gets an invite to accept in the Instagram app: Settings → Apps and websites → Tester invites).',
          'Copy the Instagram app ID and Instagram app secret from that page into the fields below.',
          'Optional, to post for accounts you do not own: submit the app for review with instagram_business_content_publish.',
        ],
      },
    };
  }

  authorizeUrl(state: string, _challenge: string, redirectUri: string) {
    const q = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: SCOPES.join(','),
      state,
      enable_fb_login: '0',
    });
    return `${this.hosts.auth}/oauth/authorize?${q}`;
  }

  async exchangeCode(code: string, _verifier: string, redirectUri: string): Promise<TokenSet> {
    const res = await fetch(`${this.hosts.token}/oauth/access_token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        code,
      }),
    });
    type Short = { access_token: string; user_id?: string | number; permissions?: string[] | string };
    const raw = await readJson<Short | { data: Short[] }>(res, 'Instagram sign-in');
    const short = 'data' in raw ? raw.data[0] : raw;
    if (!short?.access_token) throw new Error('Instagram sign-in returned no access token');

    // Short-lived (1 hour) → long-lived (60 days), refreshable with itself.
    const long = await this.get<{ access_token: string; expires_in: number }>(
      '/access_token',
      { grant_type: 'ig_exchange_token', client_secret: this.clientSecret, access_token: short.access_token },
      'Instagram token exchange',
    );
    const me = await this.get<{ user_id?: string; id?: string; username?: string }>(
      `/${VERSION}/me`,
      { fields: 'user_id,username', access_token: long.access_token },
      'Instagram profile lookup',
    );
    const id = me.user_id ?? me.id ?? (short.user_id !== undefined ? String(short.user_id) : '');
    if (!id) throw new Error('Instagram did not return the account id');
    const perms = short.permissions;
    return {
      accessToken: long.access_token,
      refreshToken: long.access_token,
      expiresAt: new Date(Date.now() + long.expires_in * 1000),
      scopes: Array.isArray(perms) ? perms : typeof perms === 'string' ? perms.split(',') : SCOPES,
      remoteAccountId: String(id),
      displayName: me.username ? `@${me.username}` : `Instagram ${id}`,
    };
  }

  async refresh(token: string) {
    const t = await this.get<{ access_token: string; expires_in: number }>(
      '/refresh_access_token',
      { grant_type: 'ig_refresh_token', access_token: token },
      'Instagram token refresh',
    );
    return { accessToken: t.access_token, refreshToken: t.access_token, expiresAt: new Date(Date.now() + t.expires_in * 1000) };
  }

  /** Instagram has no searchable tag for our idempotency key, so nothing to reconcile against. */
  async reconcile(): Promise<PublishResult | null> {
    return null;
  }

  async publish(accessToken: string, req: PublishRequest): Promise<PublishResult> {
    if (req.privacy !== 'public') throw new Error('Instagram posts are always public; choose Public to post to Instagram');
    const url = req.publicVideoUrl;
    if (!url || isPrivateHost(url)) {
      throw new Error('Instagram downloads the video itself, so storage must be reachable from the internet (set a hosted S3 bucket, not a local MinIO)');
    }
    const me = await this.get<{ user_id?: string; id?: string }>(
      `/${VERSION}/me`,
      { fields: 'user_id', access_token: accessToken },
      'Instagram profile lookup',
    );
    const igId = me.user_id ?? me.id;
    if (!igId) throw new Error('Instagram did not return the account id');

    const caption = [req.description, req.hashtags.join(' ')].filter(Boolean).join('\n\n');
    const container = await this.post<{ id: string }>(
      `/${VERSION}/${igId}/media`,
      { media_type: 'REELS', video_url: url, caption, share_to_feed: 'true', access_token: accessToken },
      'Instagram upload',
    );

    // Instagram downloads and processes the video before it can be published.
    for (let i = 0; ; i++) {
      const s = await this.get<{ status_code?: string; status?: string }>(
        `/${VERSION}/${container.id}`,
        { fields: 'status_code,status', access_token: accessToken },
        'Instagram processing check',
      );
      if (s.status_code === 'FINISHED') break;
      if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error(`Instagram could not process the video${s.status ? `: ${s.status}` : ''}`);
      if (i + 1 >= this.maxPolls) throw new Error('Instagram is still processing the video; retry in a few minutes');
      await new Promise((r) => setTimeout(r, this.pollMs));
    }

    const media = await this.post<{ id: string }>(
      `/${VERSION}/${igId}/media_publish`,
      { creation_id: container.id, access_token: accessToken },
      'Instagram publish',
    );
    return this.status(accessToken, media.id);
  }

  async status(accessToken: string, remoteId: string): Promise<PublishResult> {
    const m = await this.get<{ permalink?: string }>(
      `/${VERSION}/${remoteId}`,
      { fields: 'permalink', access_token: accessToken },
      'Instagram post lookup',
    ).catch(() => ({}) as { permalink?: string });
    return { remoteId, url: m.permalink, status: 'PUBLISHED' };
  }

  private async get<T>(path: string, q: Record<string, string>, what: string) {
    return readJson<T>(await fetch(`${this.hosts.graph}${path}?${new URLSearchParams(q)}`, { signal: AbortSignal.timeout(30_000) }), what);
  }

  private async post<T>(path: string, form: Record<string, string>, what: string) {
    const res = await fetch(`${this.hosts.graph}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(60_000),
    });
    return readJson<T>(res, what);
  }
}

/** True for URLs the platform could never fetch (loopback, private ranges, *.local). */
export function isPrivateHost(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return true;
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '::1' || (!host.includes('.') && !host.includes(':')))
    return true;
  const m = host.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}
