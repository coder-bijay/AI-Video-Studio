/**
 * Shared domain enums and types. Values mirror the Prisma enums in /prisma/schema.prisma.
 * Kept dependency-free so every app and package can import them.
 */

const values = <T extends Record<string, string>>(o: T) =>
  Object.values(o) as [T[keyof T], ...T[keyof T][]];

export const ContentType = {
  FACTUAL: 'FACTUAL',
  FICTIONAL: 'FICTIONAL',
  MIXED: 'MIXED',
  OPINION: 'OPINION',
  INSTRUCTIONAL: 'INSTRUCTIONAL',
} as const;
export type ContentType = (typeof ContentType)[keyof typeof ContentType];
export const CONTENT_TYPES = values(ContentType);

export const ContentCategory = {
  AUTOMOTIVE_PRODUCTS: 'AUTOMOTIVE_PRODUCTS',
  ANIMALS_NATURE: 'ANIMALS_NATURE',
  CHILDRENS_EDUCATION: 'CHILDRENS_EDUCATION',
  SCIENCE_TECHNOLOGY: 'SCIENCE_TECHNOLOGY',
  HISTORY_CULTURE: 'HISTORY_CULTURE',
  ENTERTAINMENT_LIFESTYLE: 'ENTERTAINMENT_LIFESTYLE',
  FICTION_STORYTELLING: 'FICTION_STORYTELLING',
  OTHER: 'OTHER',
} as const;
export type ContentCategory = (typeof ContentCategory)[keyof typeof ContentCategory];
export const CONTENT_CATEGORIES = values(ContentCategory);

/** How a video is made from the user's input (Phase 15). */
export const VideoMode = {
  /** Only an idea: the system writes everything. */
  IDEA: 'IDEA',
  /** A brief with content, script or steps; missing parts are suggested. */
  BRIEF: 'BRIEF',
  /** The user's images or footage, cut into a video with narration and transitions. */
  FOOTAGE: 'FOOTAGE',
  /** Original educational rhyme for young children with a mascot. */
  KIDS_RHYME: 'KIDS_RHYME',
  /** Follow the user's script exactly: nothing added, nothing reworded. */
  EXACT_BRIEF: 'EXACT_BRIEF',
  /** Product showcase: features, specs, offer and call to action. */
  PRODUCT: 'PRODUCT',
} as const;
export type VideoMode = (typeof VideoMode)[keyof typeof VideoMode];
export const VIDEO_MODES = values(VideoMode);

export const ClaimStatus = {
  VERIFIED: 'VERIFIED',
  PARTIALLY_VERIFIED: 'PARTIALLY_VERIFIED',
  UNVERIFIED: 'UNVERIFIED',
  CONTRADICTED: 'CONTRADICTED',
  OUTDATED: 'OUTDATED',
  NEEDS_HUMAN_REVIEW: 'NEEDS_HUMAN_REVIEW',
  NOT_APPLICABLE: 'NOT_APPLICABLE',
} as const;
export type ClaimStatus = (typeof ClaimStatus)[keyof typeof ClaimStatus];
export const CLAIM_STATUSES = values(ClaimStatus);

export const EvidenceRelation = {
  SUPPORTS: 'SUPPORTS',
  CONTRADICTS: 'CONTRADICTS',
  CONTEXT: 'CONTEXT',
} as const;
export type EvidenceRelation = (typeof EvidenceRelation)[keyof typeof EvidenceRelation];

export const RiskLevel = {
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
  CRITICAL: 'CRITICAL',
} as const;
export type RiskLevel = (typeof RiskLevel)[keyof typeof RiskLevel];
export const RISK_LEVELS = values(RiskLevel);

export const Language = { EN: 'en', NE: 'ne' } as const;
export type Language = (typeof Language)[keyof typeof Language];
export const LANGUAGES = values(Language);

export const JobStatus = {
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
} as const;
export type JobStatus = (typeof JobStatus)[keyof typeof JobStatus];

export const Platform = { YOUTUBE: 'YOUTUBE', INSTAGRAM: 'INSTAGRAM', TIKTOK: 'TIKTOK' } as const;
export type Platform = (typeof Platform)[keyof typeof Platform];
export const PLATFORMS = values(Platform);

export const RenderMode = {
  AI_ANIMATION: 'AI_ANIMATION',
  TEMPLATE_MOTION: 'TEMPLATE_MOTION',
  HYBRID: 'HYBRID',
} as const;
export type RenderMode = (typeof RenderMode)[keyof typeof RenderMode];

export const ApprovalDecision = { APPROVED: 'APPROVED', REJECTED: 'REJECTED' } as const;
export type ApprovalDecision = (typeof ApprovalDecision)[keyof typeof ApprovalDecision];

export interface VideoOutputSettings {
  width: number;
  height: number;
  fps: number;
  container: 'mp4';
  videoCodec: 'h264';
  audioCodec: 'aac';
  targetDurationSec: number;
}

/** PRD §7 default output: vertical 9:16, 1080×1920, 30 FPS, H.264/AAC MP4, ~60 s. */
export const DEFAULT_VIDEO_OUTPUT: Readonly<VideoOutputSettings> = Object.freeze({
  width: 1080,
  height: 1920,
  fps: 30,
  container: 'mp4',
  videoCodec: 'h264',
  audioCodec: 'aac',
  targetDurationSec: 60,
});

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface JobAccepted {
  jobId: string;
  status: JobStatus;
}
export * from './originality.js';
export * from './chapters.js';

/** The most scenes one script can have: about ten minutes at ten seconds a scene. */
export const MAX_SCENES = 60;
