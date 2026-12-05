/**
 * Shared domain enums and contracts used by web, api and every worker.
 * Values mirror the Prisma enums in packages/database/prisma/schema.prisma.
 */

export const ContentType = {
  FACTUAL: 'FACTUAL',
  FICTIONAL: 'FICTIONAL',
  MIXED: 'MIXED',
  OPINION: 'OPINION',
  INSTRUCTIONAL: 'INSTRUCTIONAL',
} as const;
export type ContentType = (typeof ContentType)[keyof typeof ContentType];

export const ContentCategory = {
  PRODUCTS: 'PRODUCTS',
  ANIMALS_NATURE: 'ANIMALS_NATURE',
  CHILDRENS_EDUCATION: 'CHILDRENS_EDUCATION',
  SCIENCE_TECHNOLOGY: 'SCIENCE_TECHNOLOGY',
  HISTORY_CULTURE: 'HISTORY_CULTURE',
  ENTERTAINMENT_LIFESTYLE: 'ENTERTAINMENT_LIFESTYLE',
  FICTION_STORYTELLING: 'FICTION_STORYTELLING',
  OTHER: 'OTHER',
} as const;
export type ContentCategory = (typeof ContentCategory)[keyof typeof ContentCategory];

export const CATEGORY_LABELS: Record<ContentCategory, string> = {
  PRODUCTS: 'Automotive / products',
  ANIMALS_NATURE: 'Animals / nature',
  CHILDRENS_EDUCATION: "Children's education",
  SCIENCE_TECHNOLOGY: 'Science / technology',
  HISTORY_CULTURE: 'History / culture',
  ENTERTAINMENT_LIFESTYLE: 'Entertainment / lifestyle',
  FICTION_STORYTELLING: 'Fiction / storytelling',
  OTHER: 'Other',
};

export const RiskLevel = { LOW: 'LOW', MEDIUM: 'MEDIUM', HIGH: 'HIGH' } as const;
export type RiskLevel = (typeof RiskLevel)[keyof typeof RiskLevel];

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

export const ClaimType = {
  FACTUAL: 'FACTUAL',
  CREATIVE: 'CREATIVE',
  OPINION: 'OPINION',
  INSTRUCTIONAL: 'INSTRUCTIONAL',
} as const;
export type ClaimType = (typeof ClaimType)[keyof typeof ClaimType];

export const EvidenceRelation = {
  SUPPORTS: 'SUPPORTS',
  CONTRADICTS: 'CONTRADICTS',
  CONTEXT: 'CONTEXT',
} as const;
export type EvidenceRelation = (typeof EvidenceRelation)[keyof typeof EvidenceRelation];

export const SourceType = {
  PRIMARY: 'PRIMARY',
  OFFICIAL_DOCUMENTATION: 'OFFICIAL_DOCUMENTATION',
  PEER_REVIEWED: 'PEER_REVIEWED',
  INSTITUTION: 'INSTITUTION',
  NEWS: 'NEWS',
  REFERENCE: 'REFERENCE',
  BLOG: 'BLOG',
  OTHER: 'OTHER',
} as const;
export type SourceType = (typeof SourceType)[keyof typeof SourceType];

export const ReviewDecision = {
  APPROVE: 'APPROVE',
  REJECT: 'REJECT',
  REWORD: 'REWORD',
  REMOVE: 'REMOVE',
} as const;
export type ReviewDecision = (typeof ReviewDecision)[keyof typeof ReviewDecision];

export const ResearchStatus = {
  PENDING: 'PENDING',
  RUNNING: 'RUNNING',
  AWAITING_REVIEW: 'AWAITING_REVIEW',
  FINALIZED: 'FINALIZED',
  FAILED: 'FAILED',
} as const;
export type ResearchStatus = (typeof ResearchStatus)[keyof typeof ResearchStatus];

export const RenderStatus = {
  QUEUED: 'QUEUED',
  GENERATING_ASSETS: 'GENERATING_ASSETS',
  RENDERING: 'RENDERING',
  VALIDATING: 'VALIDATING',
  READY: 'READY',
  FAILED: 'FAILED',
} as const;
export type RenderStatus = (typeof RenderStatus)[keyof typeof RenderStatus];

export const Platform = { YOUTUBE: 'YOUTUBE', INSTAGRAM: 'INSTAGRAM', TIKTOK: 'TIKTOK' } as const;
export type Platform = (typeof Platform)[keyof typeof Platform];

export const PublishStatus = {
  PENDING: 'PENDING',
  SCHEDULED: 'SCHEDULED',
  UPLOADING: 'UPLOADING',
  PUBLISHED: 'PUBLISHED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
} as const;
export type PublishStatus = (typeof PublishStatus)[keyof typeof PublishStatus];

export const JobType = {
  CLASSIFY: 'CLASSIFY',
  RESEARCH: 'RESEARCH',
  VERIFY: 'VERIFY',
  SCRIPT: 'SCRIPT',
  RENDER: 'RENDER',
  PUBLISH: 'PUBLISH',
  IMPORT_ASSET: 'IMPORT_ASSET',
} as const;
export type JobType = (typeof JobType)[keyof typeof JobType];

export const JobStatus = {
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
} as const;
export type JobStatus = (typeof JobStatus)[keyof typeof JobStatus];

/**
 * Every language a video can be made in: the languages ElevenLabs' eleven_v4 voice model speaks
 * (ISO 639-1 codes; ISO 639-3 where a language has none), sorted by English name.
 */
export const LANGUAGES = [
  { code: 'af', name: 'Afrikaans' },
  { code: 'am', name: 'Amharic' },
  { code: 'ar', name: 'Arabic' },
  { code: 'hy', name: 'Armenian' },
  { code: 'as', name: 'Assamese' },
  { code: 'ast', name: 'Asturian' },
  { code: 'az', name: 'Azerbaijani' },
  { code: 'be', name: 'Belarusian' },
  { code: 'bn', name: 'Bengali' },
  { code: 'bs', name: 'Bosnian' },
  { code: 'bg', name: 'Bulgarian' },
  { code: 'my', name: 'Burmese' },
  { code: 'yue', name: 'Cantonese' },
  { code: 'ca', name: 'Catalan' },
  { code: 'ceb', name: 'Cebuano' },
  { code: 'zh', name: 'Chinese (Mandarin)' },
  { code: 'hr', name: 'Croatian' },
  { code: 'cs', name: 'Czech' },
  { code: 'da', name: 'Danish' },
  { code: 'nl', name: 'Dutch' },
  { code: 'en', name: 'English' },
  { code: 'et', name: 'Estonian' },
  { code: 'fil', name: 'Filipino' },
  { code: 'fi', name: 'Finnish' },
  { code: 'fr', name: 'French' },
  { code: 'ff', name: 'Fula' },
  { code: 'gl', name: 'Galician' },
  { code: 'ka', name: 'Georgian' },
  { code: 'de', name: 'German' },
  { code: 'el', name: 'Greek' },
  { code: 'gu', name: 'Gujarati' },
  { code: 'ha', name: 'Hausa' },
  { code: 'he', name: 'Hebrew' },
  { code: 'hi', name: 'Hindi' },
  { code: 'hu', name: 'Hungarian' },
  { code: 'is', name: 'Icelandic' },
  { code: 'id', name: 'Indonesian' },
  { code: 'it', name: 'Italian' },
  { code: 'ja', name: 'Japanese' },
  { code: 'jv', name: 'Javanese' },
  { code: 'kam', name: 'Kamba' },
  { code: 'kn', name: 'Kannada' },
  { code: 'kk', name: 'Kazakh' },
  { code: 'ko', name: 'Korean' },
  { code: 'ckb', name: 'Kurdish (Sorani)' },
  { code: 'ky', name: 'Kyrgyz' },
  { code: 'lo', name: 'Lao' },
  { code: 'lv', name: 'Latvian' },
  { code: 'ln', name: 'Lingala' },
  { code: 'lt', name: 'Lithuanian' },
  { code: 'lg', name: 'Luganda' },
  { code: 'lb', name: 'Luxembourgish' },
  { code: 'mk', name: 'Macedonian' },
  { code: 'ms', name: 'Malay' },
  { code: 'ml', name: 'Malayalam' },
  { code: 'mt', name: 'Maltese' },
  { code: 'mr', name: 'Marathi' },
  { code: 'mn', name: 'Mongolian' },
  { code: 'mi', name: 'Māori' },
  { code: 'ne', name: 'Nepali' },
  { code: 'no', name: 'Norwegian' },
  { code: 'oc', name: 'Occitan' },
  { code: 'or', name: 'Odia' },
  { code: 'ps', name: 'Pashto' },
  { code: 'fa', name: 'Persian' },
  { code: 'pl', name: 'Polish' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'pa', name: 'Punjabi' },
  { code: 'ro', name: 'Romanian' },
  { code: 'ru', name: 'Russian' },
  { code: 'sr', name: 'Serbian' },
  { code: 'sn', name: 'Shona' },
  { code: 'sd', name: 'Sindhi' },
  { code: 'sk', name: 'Slovak' },
  { code: 'sl', name: 'Slovenian' },
  { code: 'so', name: 'Somali' },
  { code: 'es', name: 'Spanish' },
  { code: 'sw', name: 'Swahili' },
  { code: 'sv', name: 'Swedish' },
  { code: 'tg', name: 'Tajik' },
  { code: 'ta', name: 'Tamil' },
  { code: 'te', name: 'Telugu' },
  { code: 'th', name: 'Thai' },
  { code: 'tr', name: 'Turkish' },
  { code: 'uk', name: 'Ukrainian' },
  { code: 'ur', name: 'Urdu' },
  { code: 'uz', name: 'Uzbek' },
  { code: 'vi', name: 'Vietnamese' },
  { code: 'cy', name: 'Welsh' },
  { code: 'wo', name: 'Wolof' },
  { code: 'zu', name: 'Zulu' },
] as const;
export type Language = (typeof LANGUAGES)[number]['code'];
export const LANGUAGE_CODES = LANGUAGES.map((l) => l.code) as [Language, ...Language[]];

/** "ne" → "Nepali"; unknown codes come back as they are. */
export function languageName(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.name ?? code;
}

/** Default render output (spec §7). */
export const DEFAULT_OUTPUT = {
  width: 1080,
  height: 1920,
  fps: 30,
  container: 'mp4',
  videoCodec: 'h264',
  audioCodec: 'aac',
  targetDurationSec: 60,
} as const;
/** Render templates (FFmpeg, Phase 9). Styles live in @avs/video-core. */
export const TEMPLATE_IDS = ['clean', 'bold', 'kids'] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export type OutputSettings = {
  width: number;
  height: number;
  fps: number;
  container: string;
  videoCodec: string;
  audioCodec: string;
  targetDurationSec: number;
  /** Absent on revisions rendered before templates existed: they use the default. */
  template?: TemplateId;
  /** Burn captions into the picture. Absent → the worker's BURN_SUBTITLES default. */
  captions?: boolean;
  /** Title strip (project name + video title) over the first scene. */
  titleCard?: boolean;
};

/** Structured script (spec §6). */
export interface ScriptScene {
  order: number;
  durationSec: number;
  narration: string;
  onScreenText?: string;
  visualPrompt?: string;
  motionPrompt?: string;
  transition?: string;
  mode: 'AI_IMAGE' | 'AI_ANIMATION' | 'TEMPLATE_MOTION' | 'USER_ASSET';
  /** IDs of VERIFIED claims this scene asserts. Required for factual segments. */
  claimIds: string[];
}

export interface StructuredScript {
  title: string;
  hook: string;
  intro: string;
  keyPoints: string[];
  scenes: ScriptScene[];
  cta: string;
  ending: string;
  metadata: {
    description: string;
    caption: string;
    hashtags: string[];
    thumbnailText: string;
  };
}

/** Versioned queue payloads (spec §13). Never put credentials in these. */
export interface QueuePayloadBase {
  schemaVersion: 1;
  correlationId: string;
  ownerId: string;
  entityId: string;
  jobId: string;
  /** W3C trace context added by the producer when tracing is on (optional, so still v1). */
  traceparent?: string;
  tracestate?: string;
}
export type ClassifyPayload = QueuePayloadBase;
export type ResearchPayload = QueuePayloadBase & { reportId: string };
export type VerifyPayload = QueuePayloadBase & { reportId: string };
export type ScriptPayload = QueuePayloadBase & { language: Language; reportId?: string };
export type RenderPayload = QueuePayloadBase & { videoId: string };
export type PublishPayload = QueuePayloadBase & { publishJobId: string };
/** Auto mode: look at where a video idea is and start its next step (entityId = content item). */
export type AutopilotPayload = QueuePayloadBase;
/** Auto mode: build the video from a script (scene media, free-licence stock photos), then render it. */
export type ProducePayload = QueuePayloadBase & { scriptVersionId: string };
/** Import a stock image by provider id; the worker looks the URL up itself (never from the client). */
export type ImportAssetPayload = QueuePayloadBase & {
  projectId: string;
  provider: 'openverse';
  externalId: string;
  /** Refuse anything that is not public domain from a curated source (auto mode, "public domain only"). Optional: older payloads omit it. */
  publicDomainOnly?: boolean;
};

/** Maintenance queue: scan one uploaded asset for malware. Carries only ids. */
export interface AssetScanPayload {
  schemaVersion: 1;
  correlationId: string;
  ownerId: string;
  assetId: string;
  traceparent?: string;
  tracestate?: string;
}

/** Maintenance queue: erase an account the owner asked to delete. Carries only ids. */
export interface AccountDeletionPayload {
  schemaVersion: 1;
  correlationId: string;
  userId: string;
  traceparent?: string;
  tracestate?: string;
}

/* ------------------------- copyright safety ------------------------- */

/**
 * Other creators' platforms. Their videos, posts and captions are someone else's work, so they are
 * never used as research sources or media; facts come from the open web (encyclopedias, news,
 * official sites), and the video is written fresh.
 */
export const CREATOR_PLATFORM_HOSTS = [
  'youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'tiktok.com',
  'instagram.com',
  'facebook.com',
  'fb.watch',
  'threads.net',
  'x.com',
  'twitter.com',
  'snapchat.com',
  'pinterest.com',
  'vimeo.com',
  'dailymotion.com',
  'twitch.tv',
  'reddit.com',
] as const;

export function isCreatorPlatformUrl(raw: string): boolean {
  let host: string;
  try {
    host = new URL(raw).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return false;
  }
  return CREATOR_PLATFORM_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

