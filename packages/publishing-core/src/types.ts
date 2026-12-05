import type { Platform } from '@avs/shared-types';

/* ------------------------------ Contracts ------------------------------ */

export interface PublishRequest {
  /** Signed URL reachable from the worker (private network). */
  videoUrl: string;
  /** Signed URL reachable from the internet, for platforms that fetch the file themselves (Instagram). */
  publicVideoUrl?: string;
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

export type PrivacyOption = 'public' | 'unlisted' | 'private';

/** How to create the developer app the owner pastes keys from (shown on the Social accounts page). */
export interface SetupGuide {
  consoleUrl: string;
  /** Label for the client id field on that platform (Google: Client ID, TikTok: Client key, Instagram: App ID). */
  idLabel: string;
  secretLabel: string;
  steps: string[];
  /** Redirect URLs must be https on this platform (localhost http is refused). */
  httpsOnly: boolean;
}

export interface PlatformCapabilities {
  platform: Platform;
  configured: boolean;
  supportsScheduling: boolean;
  /** Privacy levels the platform can honour; anything else is refused before upload. */
  privacyOptions: PrivacyOption[];
  thumbnail: ThumbnailSpec;
  requiredScopes: string[];
  requirements: string[];
  setup: SetupGuide;
}

/** The developer-app keys an owner enters for one platform (or the server's .env fallback). */
export interface AppCredentials {
  clientId: string;
  clientSecret: string;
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

export const NO_THUMBNAIL: ThumbnailSpec = { supported: false, mimeTypes: [], maxBytes: 0, notes: [] };

/** Reads a JSON body, turning platform error payloads into a readable message (never echoes tokens). */
export async function readJson<T>(res: Response, what: string): Promise<T> {
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = {};
  }
  if (!res.ok) throw new Error(`${what} failed (${res.status})${platformMessage(body)}`);
  return body as T;
}

function platformMessage(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const b = body as { error?: unknown; error_description?: unknown; error_message?: unknown; message?: unknown };
  const e = b.error;
  const msg =
    (typeof e === 'object' && e && 'message' in e && typeof e.message === 'string' && e.message) ||
    (typeof b.error_description === 'string' && b.error_description) ||
    (typeof b.error_message === 'string' && b.error_message) ||
    (typeof b.message === 'string' && b.message) ||
    (typeof e === 'string' && e) ||
    '';
  return msg ? `: ${msg.slice(0, 200)}` : '';
}
