import type { Platform } from '@uvs/shared-types';
import type { TokenCipher } from './crypto.js';
import { createSocialAdapters, type SocialProviderConfig } from './index.js';
import type { SocialAdapter } from './types.js';

/** A platform's OAuth app keys as stored by an admin (the secret still encrypted). */
export interface StoredAppCredential {
  platform: Platform;
  clientId: string;
  clientSecretEnc: string;
}

/** The environment variables each platform's keys live in. */
export const APP_KEY_ENV: Record<
  Platform,
  { id: keyof SocialProviderConfig; secret: keyof SocialProviderConfig }
> = {
  YOUTUBE: { id: 'GOOGLE_CLIENT_ID', secret: 'GOOGLE_CLIENT_SECRET' },
  INSTAGRAM: { id: 'INSTAGRAM_CLIENT_ID', secret: 'INSTAGRAM_CLIENT_SECRET' },
  TIKTOK: { id: 'TIKTOK_CLIENT_KEY', secret: 'TIKTOK_CLIENT_SECRET' },
};

/** Encryption context of a stored app secret: a secret sealed for one platform opens for no other. */
export const appSecretContext = (platform: Platform) => `app-credential:${platform}`;

/** Where a platform's keys come from: the server's environment wins over keys saved in the app. */
export function appKeySource(
  base: SocialProviderConfig,
  platform: Platform,
  stored: readonly Pick<StoredAppCredential, 'platform'>[],
): 'env' | 'saved' | 'none' {
  const env = APP_KEY_ENV[platform];
  if (base[env.id] && base[env.secret]) return 'env';
  return stored.some((s) => s.platform === platform) ? 'saved' : 'none';
}

/**
 * The provider config with saved keys filled in for platforms the environment leaves unset. A saved
 * secret that no longer decrypts (the key was rotated away) is skipped, so that platform reads as
 * not set up instead of failing every request.
 */
export function withStoredAppKeys(
  base: SocialProviderConfig,
  stored: readonly StoredAppCredential[],
  cipher: TokenCipher | null,
): SocialProviderConfig {
  const out: SocialProviderConfig = { ...base };
  if (!cipher) return out;
  for (const s of stored) {
    if (appKeySource(base, s.platform, []) === 'env') continue;
    try {
      const secret = cipher.decrypt(s.clientSecretEnc, appSecretContext(s.platform));
      const env = APP_KEY_ENV[s.platform];
      Object.assign(out, { [env.id]: s.clientId, [env.secret]: secret });
    } catch {
      // Unreadable with the current keys: leave this platform unset.
    }
  }
  return out;
}

/**
 * The adapters to use right now: built from the environment plus the keys saved in the app, and
 * rebuilt at most every `ttlMs` (or at once after `invalidate`), so a key saved in the app is used
 * by every service within that time, without a restart.
 */
export class SocialAdapterRegistry {
  private cached: { at: number; adapters: Record<Platform, SocialAdapter | null> } | null = null;

  constructor(
    private readonly base: SocialProviderConfig,
    private readonly load: () => Promise<StoredAppCredential[]>,
    private readonly cipher: TokenCipher | null,
    private readonly ttlMs = 30_000,
    private readonly now: () => number = Date.now,
  ) {}

  async current(): Promise<Record<Platform, SocialAdapter | null>> {
    if (this.cached && this.now() - this.cached.at < this.ttlMs) return this.cached.adapters;
    let stored: StoredAppCredential[] = [];
    try {
      stored = await this.load();
    } catch {
      // The database is unreachable: keep what was built last, else the environment's keys.
      if (this.cached) return this.cached.adapters;
    }
    const adapters = createSocialAdapters(withStoredAppKeys(this.base, stored, this.cipher));
    this.cached = { at: this.now(), adapters };
    return adapters;
  }

  invalidate(): void {
    this.cached = null;
  }
}
