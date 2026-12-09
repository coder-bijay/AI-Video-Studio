import type { Platform } from '@uvs/shared-types';
import { captionWithTags } from './http.js';
import { PLATFORM_INFO } from './platforms.js';
import type { AccountLimits } from './types.js';

export interface DestinationInput {
  title: string;
  caption: string;
  hashtags: string[];
  privacy: string | null;
  coverTimeSec: number | null;
  thumbnailAssetId: string | null;
  madeForKids: boolean;
}

export interface VideoFacts {
  durationSec: number;
  sizeBytes: number;
  width: number;
  height: number;
}

export interface Issue {
  field: string;
  message: string;
}

/**
 * Checks one destination against the platform's rules and, when known, the account's live limits
 * (P12-BE-02). Errors block publishing; warnings are shown in the confirmation.
 */
export function checkDestination(
  platform: Platform,
  d: DestinationInput,
  video: VideoFacts,
  limits: AccountLimits | null,
): { errors: Issue[]; warnings: Issue[] } {
  const info = PLATFORM_INFO[platform];
  const c = info.capabilities;
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const err = (field: string, message: string) => errors.push({ field, message });
  const warn = (field: string, message: string) => warnings.push({ field, message });

  if (platform === 'YOUTUBE') {
    if (!d.title) err('title', 'YouTube needs a title');
    else if (d.title.length > (c.titleMax ?? 100))
      err('title', `Titles can be at most ${String(c.titleMax)} characters`);
    if (/[<>]/.test(d.title)) err('title', 'YouTube titles cannot contain < or >');
    if (/[<>]/.test(d.caption)) err('caption', 'YouTube descriptions cannot contain < or >');
  } else if (d.title) {
    warn('title', `${info.label} has no separate title; it is not sent`);
  }

  const fullCaption = captionWithTags(d.caption, d.hashtags);
  if (fullCaption.length > c.captionMax)
    err(
      'caption',
      `The caption with hashtags is ${String(fullCaption.length)} characters; ${info.label} allows ${String(c.captionMax)}`,
    );
  if (d.hashtags.length > c.hashtagsMax)
    err('hashtags', `${info.label} allows at most ${String(c.hashtagsMax)} hashtags`);
  if (platform !== 'YOUTUBE' && !d.caption.trim() && !d.hashtags.length)
    warn('caption', 'The post has no caption');

  // Visibility.
  const allowed = platform === 'TIKTOK' ? (limits?.privacy ?? null) : c.privacy;
  if (platform === 'INSTAGRAM') {
    if (d.privacy) err('privacy', 'Instagram posts have no visibility setting');
  } else if (!d.privacy) {
    err('privacy', `Choose who can see it on ${info.label}`);
  } else if (allowed && !allowed.includes(d.privacy)) {
    err('privacy', `Choose one of: ${allowed.join(', ')}`);
  }

  // Length, size and shape.
  const max = Math.min(c.maxDurationSec, limits?.maxDurationSec ?? Infinity);
  if (video.durationSec < c.minDurationSec)
    err(
      'video',
      `${info.label} needs at least ${String(c.minDurationSec)} s; this video is ${video.durationSec.toFixed(1)} s`,
    );
  if (video.durationSec > max)
    err(
      'video',
      `${info.label} allows up to ${String(max)} s here; this video is ${video.durationSec.toFixed(1)} s`,
    );
  if (video.sizeBytes > c.maxSizeBytes) err('video', `The file is too large for ${info.label}`);
  if (platform === 'YOUTUBE' && (video.durationSec > 180 || video.width >= video.height))
    warn(
      'video',
      'This will be a regular YouTube video, not a Short (Shorts are vertical and up to 3 minutes)',
    );
  if (platform !== 'YOUTUBE' && video.width >= video.height)
    warn(
      'video',
      `${info.label} shows vertical (9:16) videos best; this one is ${String(video.width)}×${String(video.height)}`,
    );

  // Cover and thumbnail.
  if (d.coverTimeSec !== null) {
    if (!c.coverFrame)
      err('coverTimeSec', `${info.label} uses a thumbnail image, not a cover frame`);
    else if (d.coverTimeSec > video.durationSec)
      err('coverTimeSec', 'The cover time is after the end of the video');
  }
  if (d.thumbnailAssetId && !c.customThumbnail)
    err('thumbnailAssetId', `${info.label} does not take a custom thumbnail`);
  if (d.madeForKids && platform !== 'YOUTUBE')
    warn(
      'madeForKids',
      `${info.label} has no "made for kids" setting; set the audience in the app if needed`,
    );

  if (limits && !limits.canPost)
    err('account', limits.reason ?? `${info.label} is not accepting posts from this account`);
  return { errors, warnings };
}
