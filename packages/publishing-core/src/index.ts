import type { Platform } from '@uvs/shared-types';
import { InstagramAdapter } from './adapters/instagram.js';
import { MockSocialAdapter } from './adapters/mock.js';
import { TikTokAdapter } from './adapters/tiktok.js';
import { YouTubeAdapter } from './adapters/youtube.js';
import type { SocialAdapter } from './types.js';

export * from './crypto.js';
export * from './platforms.js';
export * from './types.js';
export { captionWithTags } from './http.js';
export { InstagramAdapter, MockSocialAdapter, TikTokAdapter, YouTubeAdapter };

export interface SocialProviderConfig {
  /** `mock` uses stand-ins for every platform (development and tests only). */
  SOCIAL_PROVIDER_MODE?: 'live' | 'mock';
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  INSTAGRAM_CLIENT_ID?: string;
  INSTAGRAM_CLIENT_SECRET?: string;
  TIKTOK_CLIENT_KEY?: string;
  TIKTOK_CLIENT_SECRET?: string;
}

/** One adapter per platform, or null when that platform has no app credentials configured. */
export function createSocialAdapters(
  c: SocialProviderConfig,
): Record<Platform, SocialAdapter | null> {
  if (c.SOCIAL_PROVIDER_MODE === 'mock')
    return {
      YOUTUBE: new MockSocialAdapter('YOUTUBE'),
      INSTAGRAM: new MockSocialAdapter('INSTAGRAM'),
      TIKTOK: new MockSocialAdapter('TIKTOK'),
    };
  return {
    YOUTUBE:
      c.GOOGLE_CLIENT_ID && c.GOOGLE_CLIENT_SECRET
        ? new YouTubeAdapter(c.GOOGLE_CLIENT_ID, c.GOOGLE_CLIENT_SECRET)
        : null,
    INSTAGRAM:
      c.INSTAGRAM_CLIENT_ID && c.INSTAGRAM_CLIENT_SECRET
        ? new InstagramAdapter(c.INSTAGRAM_CLIENT_ID, c.INSTAGRAM_CLIENT_SECRET)
        : null,
    TIKTOK:
      c.TIKTOK_CLIENT_KEY && c.TIKTOK_CLIENT_SECRET
        ? new TikTokAdapter(c.TIKTOK_CLIENT_KEY, c.TIKTOK_CLIENT_SECRET)
        : null,
  };
}

/** Access tokens are refreshed this long before they expire. */
export const REFRESH_MARGIN_MS = 5 * 60_000;
export const needsRefresh = (expiresAt: Date | null, now = new Date()) =>
  !!expiresAt && expiresAt.getTime() - now.getTime() < REFRESH_MARGIN_MS;
export * from './vault.js';
export * from './validate.js';
export * from './app-credentials.js';
