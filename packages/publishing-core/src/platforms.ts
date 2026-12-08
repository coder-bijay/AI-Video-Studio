import type { Platform } from '@uvs/shared-types';

export interface PlatformCapabilities {
  /** The platform itself can hold a post until a time. We schedule in our worker either way. */
  nativeScheduling: boolean;
  minDurationSec: number;
  maxDurationSec: number;
  maxSizeBytes: number;
  titleMax: number | null;
  captionMax: number;
  hashtagsMax: number;
  /** Privacy choices; empty when the platform has none. TikTok's list comes from the account. */
  privacy: string[];
  customThumbnail: boolean;
  coverFrame: boolean;
}

export interface PlatformInfo {
  platform: Platform;
  label: string;
  api: string;
  requiredScopes: string[];
  scopeLabels: Record<string, string>;
  capabilities: PlatformCapabilities;
  /** Eligibility and review requirements (P11-QA-01). Recheck against current docs before launch. */
  requirements: string[];
  docsUrl: string;
}

/**
 * Platform rules as documented by each platform. They change: docs/PLATFORM-REQUIREMENTS.md
 * records when they were last checked and what must be re-verified before going live.
 */
export const PLATFORM_INFO: Record<Platform, PlatformInfo> = {
  YOUTUBE: {
    platform: 'YOUTUBE',
    label: 'YouTube',
    api: 'YouTube Data API v3 (Google OAuth 2.0)',
    requiredScopes: [
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.readonly',
    ],
    scopeLabels: {
      'https://www.googleapis.com/auth/youtube.upload': 'Upload videos',
      'https://www.googleapis.com/auth/youtube.readonly': 'See your channel and uploads',
    },
    capabilities: {
      nativeScheduling: true,
      minDurationSec: 1,
      maxDurationSec: 900,
      maxSizeBytes: 256 * 1024 ** 3,
      titleMax: 100,
      captionMax: 5000,
      hashtagsMax: 15,
      privacy: ['public', 'unlisted', 'private'],
      customThumbnail: true,
      coverFrame: false,
    },
    requirements: [
      'A Google Cloud project with the YouTube Data API enabled and an OAuth consent screen.',
      'Uploads from unverified API projects are locked to private until the project passes a YouTube API audit.',
      'Each upload costs API quota (the default daily quota allows only a few uploads).',
      'Vertical videos up to 3 minutes are treated as Shorts. Unverified channels can upload up to 15 minutes. Custom thumbnails need a verified channel.',
    ],
    docsUrl: 'https://developers.google.com/youtube/v3/guides/uploading_a_video',
  },
  INSTAGRAM: {
    platform: 'INSTAGRAM',
    label: 'Instagram',
    api: 'Instagram API with Instagram Login (content publishing)',
    requiredScopes: ['instagram_business_basic', 'instagram_business_content_publish'],
    scopeLabels: {
      instagram_business_basic: 'See your profile',
      instagram_business_content_publish: 'Publish Reels',
    },
    capabilities: {
      nativeScheduling: false,
      minDurationSec: 3,
      maxDurationSec: 900,
      maxSizeBytes: 300 * 1024 ** 2,
      titleMax: null,
      captionMax: 2200,
      hashtagsMax: 30,
      privacy: [],
      customThumbnail: false,
      coverFrame: true,
    },
    requirements: [
      'Only Instagram professional accounts (Business or Creator) can publish through the API.',
      'The Meta app needs advanced access to the publishing permission, which requires App Review.',
      'Instagram downloads the video from a public URL, so storage must be reachable from the internet.',
      'Accounts can publish a limited number of posts through the API per 24 hours (100 at the time of writing).',
    ],
    docsUrl: 'https://developers.facebook.com/docs/instagram-platform/content-publishing',
  },
  TIKTOK: {
    platform: 'TIKTOK',
    label: 'TikTok',
    api: 'TikTok Content Posting API (Direct Post)',
    requiredScopes: ['user.info.basic', 'video.publish'],
    scopeLabels: {
      'user.info.basic': 'See your profile',
      'video.publish': 'Post videos to your profile',
    },
    capabilities: {
      nativeScheduling: false,
      minDurationSec: 3,
      maxDurationSec: 600,
      maxSizeBytes: 4 * 1024 ** 3,
      titleMax: null,
      captionMax: 2200,
      hashtagsMax: 30,
      privacy: [],
      customThumbnail: false,
      coverFrame: true,
    },
    requirements: [
      'Until the app passes TikTok’s audit, every post is private (visible only to the creator).',
      'Before posting, the app must read the creator’s allowed privacy options and maximum length; the user picks privacy each time (no default).',
      'TikTok’s UX rules require showing the account, the caption and an explicit consent before posting.',
      'Creators have a daily posting cap through the API.',
    ],
    docsUrl: 'https://developers.tiktok.com/doc/content-posting-api-get-started',
  },
};

export const missingScopes = (platform: Platform, granted: string[]) =>
  PLATFORM_INFO[platform].requiredScopes.filter((s) => !granted.includes(s));
