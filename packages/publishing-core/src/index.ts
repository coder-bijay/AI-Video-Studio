import type { Platform } from '@uvs/shared-types';

/** One adapter per platform (PRD §8): YouTube, Instagram, TikTok. */
export interface PublishingAdapter {
  readonly platform: Platform;
  capabilities(): Promise<{ canSchedule: boolean; maxDurationSec: number; scopes: string[] }>;
}
