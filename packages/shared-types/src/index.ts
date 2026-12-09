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

/**
 * Extra formats of a revision, rendered with the main 9:16 file from the same scenes and approved
 * together with it (one decision, each file checksummed): e.g. a 16:9 cut for YouTube next to the Short.
 */
export const EXTRA_FORMATS = {
  'square-1080': { width: 1080, height: 1080, label: 'Square 1:1 (1080×1080)' },
  'landscape-1080': { width: 1920, height: 1080, label: 'Landscape 16:9 (1920×1080)' },
} as const;
export const EXTRA_FORMAT_IDS = Object.keys(EXTRA_FORMATS) as (keyof typeof EXTRA_FORMATS)[];
export type ExtraFormatId = keyof typeof EXTRA_FORMATS;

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
  /** Title strip (the video's title) over the first scene. */
  titleCard?: boolean;
  /** Optional mark in a bottom corner for the whole video: text, or the owner's logo image. */
  watermark?: WatermarkSetting | null;
  /** Background music under the narration (lowered while words are spoken); absent/null = none. */
  music?: MusicSetting | null;
  /** Extra formats rendered with this revision (the main file stays width × height). */
  extraFormats?: ExtraFormatId[];
};

/**
 * Background music that nobody can claim (docs/media-rights.md): a track the app makes for this
 * video with FFmpeg in the chosen mood, or one of the owner's own uploaded audio files.
 */
export const MUSIC_MOODS = ['calm', 'cheerful', 'gentle', 'upbeat', 'mysterious', 'epic'] as const;
export type MusicMood = (typeof MUSIC_MOODS)[number];
export type MusicSetting = {
  source: 'generated' | 'upload';
  mood: MusicMood;
  /** source "upload": the owner's own audio asset. */
  assetId?: string;
  /** Loudness of the music under the voice, 0.02–0.5 (default 0.2). */
  volume?: number;
};
export const DEFAULT_MUSIC_VOLUME = 0.2;

/** Mood words first ("gentle ukulele" is gentle), then instruments and settings that suggest one. */
const MOOD_WORDS: [MusicMood, RegExp][] = [
  ['mysterious', /myster|suspense|spooky|eerie|dark|secret|ghost/],
  ['epic', /epic|cinematic|dramatic|heroic|powerful|grand/],
  ['upbeat', /upbeat|energetic|fast|exciting|lively|hype/],
  ['cheerful', /cheer|happy|fun|playful|bright|joy|silly|bouncy/],
  ['gentle', /gentle|soft|tender|warm|cosy|cozy|lullaby/],
  ['calm', /calm|relax|peace|ambient|chill|soothing|meditat|quiet/],
];
const MOOD_HINTS: [MusicMood, RegExp][] = [
  ['mysterious', /space|night|cave|deep sea|unknown/],
  ['epic', /orchestra|trailer|battle|history|war|mountain/],
  ['upbeat', /dance|pop|sport|action|drums?|electronic/],
  ['cheerful', /ukulele|whistl|kids?|child|cartoon/],
  ['gentle', /bedtime|sleep|story|piano|acoustic|guitar|harp/],
  ['calm', /nature|ocean|forest|rain|lo-?fi/],
];

/** The music mood a brief's words ask for ("gentle ukulele" → gentle, "ukulele" → cheerful), else `fallback`. */
export function musicMoodFor(text: string | null | undefined, fallback: MusicMood = 'calm'): MusicMood {
  const t = (text ?? '').toLowerCase();
  return MOOD_WORDS.find(([, re]) => re.test(t))?.[0] ?? MOOD_HINTS.find(([, re]) => re.test(t))?.[0] ?? fallback;
}

/** False when the brief says no music ("Music: none", "no background music"). */
export function musicWanted(text: string | null | undefined): boolean {
  const t = (text ?? '')
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/, '');
  if (/^(no|none|off|silent|silence|nothing|n\/a)$/.test(t)) return false;
  return !/\b(no\s+(background\s+)?music|without\s+(any\s+)?music|music\s*:\s*(no|none|off))\b/.test(t);
}

export type WatermarkCorner = 'bottom-right' | 'bottom-left';
/** Stored on a revision and as the project default (Project.settings.watermark). */
export type WatermarkSetting = {
  text?: string;
  logoAssetId?: string;
  corner: WatermarkCorner;
};

/** The project's default watermark from its settings, or null when none (or not a valid one) is set. */
export function projectWatermark(settings: unknown): WatermarkSetting | null {
  const w = (settings as { watermark?: unknown } | null)?.watermark as Record<string, unknown> | null | undefined;
  if (!w || typeof w !== 'object') return null;
  const text = typeof w.text === 'string' && w.text.trim() ? w.text.trim().slice(0, 40) : undefined;
  const logoAssetId = typeof w.logoAssetId === 'string' && w.logoAssetId ? w.logoAssetId : undefined;
  if (!text && !logoAssetId) return null;
  return { ...(text && { text }), ...(logoAssetId && { logoAssetId }), corner: w.corner === 'bottom-left' ? 'bottom-left' : 'bottom-right' };
}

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
  /** A short hello to the viewers, spoken at the start of scene 1 (older scripts may lack it). */
  greeting?: string;
  hook: string;
  intro: string;
  keyPoints: string[];
  scenes: ScriptScene[];
  cta: string;
  ending: string;
  /** Owner's own script only: sentences taken out because no source backed them. */
  changes?: { scene: number; removed: string; reason: string }[];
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
/** deeper: auto mode's second round (each unbacked fact searched on its own). Optional, so v1 payloads stay valid. */
export type ResearchPayload = QueuePayloadBase & { reportId: string; deeper?: boolean };
export type VerifyPayload = QueuePayloadBase & { reportId: string };
export type ScriptPayload = QueuePayloadBase & { language: Language; reportId?: string };
export type RenderPayload = QueuePayloadBase & { videoId: string };
export type PublishPayload = QueuePayloadBase & { publishJobId: string };
/** Auto mode: look at where a video idea is and start its next step (entityId = content item). */
/** retry: a scheduled automatic retry after a passing failure (resumes only a stop that promised it). */
export type AutopilotPayload = QueuePayloadBase & { retry?: boolean };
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

/* ------------------------------ scene timing ------------------------------ */

/** Shortest scene that can still be read. */
export const MIN_SCENE_SECONDS = 1.5;
/** Pause kept after the last spoken word of a scene, before the next scene starts. */
export const NARRATION_BREATH = 0.5;

/**
 * How long a narrated scene lasts: its recorded words plus a short pause, rounded up to a tenth
 * (at least MIN_SCENE_SECONDS). The words decide both ways: never cut off, and no long silence
 * after them while the picture waits. `keepLonger` keeps a longer planned length (a video clip
 * the owner wants to show in full).
 */
export function sceneSecondsForAudio(plannedSec: number, audioSec: number, opts: { keepLonger?: boolean } = {}): number {
  if (!(audioSec > 0)) return plannedSec;
  const fitted = Math.max(MIN_SCENE_SECONDS, Math.ceil((audioSec + NARRATION_BREATH) * 10) / 10);
  return opts.keepLonger ? Math.max(plannedSec, fitted) : fitted;
}

/**
 * When the script's narration fills well under the video's length (under 70 %), how many words it
 * should have instead (~2.5 a second); null when it is long enough. Used to ask the writer once more.
 */
export function narrationShortfall(scenes: readonly { narration: string }[], targetSec: number, pace = 1): { spokenSec: number; wantWords: number } | null {
  const spokenSec = Math.round(scenes.reduce((n, s) => n + speechSeconds(s.narration, pace) + (s.narration.trim() ? NARRATION_BREATH : 0), 0) * 10) / 10;
  if (!(targetSec > 0) || spokenSec >= targetSec * 0.7) return null;
  return { spokenSec, wantWords: Math.round(targetSec * 2.5 * pace) };
}

/**
 * About how long narration takes to say, in seconds: ~2.6 words a second for space-separated
 * languages, ~4.5 characters a second for Chinese, Japanese, Korean and Thai. Faster pace, less time.
 */
export function speechSeconds(text: string, pace = 1): number {
  const t = text.trim();
  if (!t) return 0;
  const dense = (t.match(/[぀-ヿ㐀-鿿가-힯฀-๿]/g) ?? []).length;
  const words = t
    .replace(/[぀-ヿ㐀-鿿가-힯฀-๿]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.round(((words / 2.6 + dense / 4.5) / (pace > 0 ? pace : 1)) * 10) / 10;
}

/** The total the scenes may add up to for a video of `targetSec`: ±10 %, at least ±1.5 s. */
export function durationWindow(targetSec: number): { min: number; max: number } {
  const slack = Math.max(1.5, targetSec * 0.1);
  return { min: Math.max(MIN_SCENE_SECONDS, Math.round((targetSec - slack) * 10) / 10), max: Math.round((targetSec + slack) * 10) / 10 };
}

export interface TimingIssue {
  /** null: about the whole video. */
  scene: number | null;
  /** error: blocks rendering. warning: allowed, but worth a look. */
  level: 'error' | 'warning';
  message: string;
}

export interface TimedScene {
  order: number;
  durationSec: number;
  narration: string;
  /** Length of the video clip on this scene, when there is one. */
  clipSec?: number | null;
}

/**
 * Checks scene lengths against the video's length, each scene's narration and each clip.
 * `checkNarration` limits the narration check to some scenes (e.g. only the ones being edited).
 */
export function checkSceneTiming(
  scenes: readonly TimedScene[],
  targetSec: number,
  opts: { pace?: number; checkNarration?: ReadonlySet<number> } = {},
): TimingIssue[] {
  const issues: TimingIssue[] = [];
  const total = Math.round(scenes.reduce((n, s) => n + s.durationSec, 0) * 10) / 10;
  const { min, max } = durationWindow(targetSec);
  // What the words alone need (each scene at least its narration plus a pause).
  const wordsNeed = Math.ceil(scenes.reduce((n, s) => n + Math.max(MIN_SCENE_SECONDS, speechSeconds(s.narration, opts.pace) + NARRATION_BREATH), 0) * 2) / 2;
  if (total < min && total >= wordsNeed - 1 && total <= wordsNeed * 1.15 + 1)
    // Shorter only because there are few words: scenes follow their words, so no silent gaps.
    issues.push({
      scene: null,
      level: 'warning',
      message: `The words fill about ${wordsNeed} s, so this video runs ${total} s instead of ${targetSec} s. Add narration if it must be ${targetSec} s.`,
    });
  else if (total > max && total <= Math.max(max, wordsNeed + 1))
    // Longer only because the words need it: the video simply runs longer, nothing is cut.
    issues.push({
      scene: null,
      level: 'warning',
      message: `The words need about ${wordsNeed} s, so this video runs ${total} s instead of ${targetSec} s. Shorten some narration if it must stay at ${targetSec} s.`,
    });
  else if (total < min || total > max)
    issues.push({
      scene: null,
      level: 'error',
      message: `The scenes add up to ${total} s, but this video is ${targetSec} s. Make them add up to between ${min} and ${max} s (or use “Fit to ${targetSec} s”).`,
    });
  for (const s of scenes) {
    if (s.durationSec < MIN_SCENE_SECONDS) issues.push({ scene: s.order, level: 'error', message: `Scene ${s.order} is shorter than ${MIN_SCENE_SECONDS} s.` });
    if (!opts.checkNarration || opts.checkNarration.has(s.order)) {
      const need = speechSeconds(s.narration, opts.pace);
      // Never an error: the render lengthens a scene to its recorded words, so nothing is cut off.
      if (need > s.durationSec + 0.2)
        issues.push({
          scene: s.order,
          level: 'warning',
          message: `Scene ${s.order}'s words need about ${need} s; the scene (${s.durationSec} s) will be lengthened to fit them when rendered.`,
        });
    }
    if (s.clipSec != null && s.clipSec > 0) {
      if (s.clipSec + 0.2 < s.durationSec)
        issues.push({
          scene: s.order,
          level: 'warning',
          message: `Scene ${s.order}'s clip is ${s.clipSec} s, shorter than the scene (${s.durationSec} s): it will play again from the start.`,
        });
      else if (s.clipSec > s.durationSec + 0.5)
        issues.push({ scene: s.order, level: 'warning', message: `Scene ${s.order} uses only the first ${s.durationSec} s of its ${s.clipSec} s clip.` });
    }
  }
  return issues;
}

/**
 * Automatic timing, as the render does it: each narrated scene lasts its words plus a short pause
 * (half seconds); scenes without narration keep their length. What the editor's "Auto timing" applies.
 */
export function autoTiming<T extends { durationSec: number; narration: string }>(scenes: readonly T[], pace = 1): T[] {
  return scenes.map((s) =>
    s.narration.trim()
      ? { ...s, durationSec: Math.max(MIN_SCENE_SECONDS, Math.ceil((speechSeconds(s.narration, pace) + NARRATION_BREATH) * 2) / 2) }
      : { ...s },
  );
}

/** Scales scene lengths so they add up to `targetSec` (half seconds, each at least MIN_SCENE_SECONDS). */
export function fitToDuration<T extends { durationSec: number }>(scenes: readonly T[], targetSec: number): T[] {
  const total = scenes.reduce((n, s) => n + s.durationSec, 0);
  if (!scenes.length || !(total > 0) || !(targetSec > 0)) return scenes.map((s) => ({ ...s }));
  const out = scenes.map((s) => ({ ...s, durationSec: Math.max(MIN_SCENE_SECONDS, Math.round(((s.durationSec * targetSec) / total) * 2) / 2) }));
  const diff = targetSec - out.reduce((n, s) => n + s.durationSec, 0);
  const longest = out.reduce((best, s, i) => (s.durationSec > out[best]!.durationSec ? i : best), 0);
  if (out[longest]!.durationSec + diff >= MIN_SCENE_SECONDS) out[longest]!.durationSec += diff;
  return out;
}

/**
 * Gives every scene enough time for its narration (plus a short breath), taking that time from
 * scenes with room to spare, so the total stays at `targetSec` when it can. If the words need more
 * than the whole video, each scene gets what it needs.
 */
export function fitNarration<T extends { durationSec: number; narration: string }>(scenes: readonly T[], targetSec: number, pace = 1): T[] {
  const needed = (breath: number) => scenes.map((s) => Math.max(MIN_SCENE_SECONDS, Math.ceil((speechSeconds(s.narration, pace) + breath) * 2) / 2));
  let need = needed(0.4);
  if (scenes.every((s, i) => s.durationSec >= need[i]!)) return scenes.map((s) => ({ ...s }));
  // The breath is a nicety: drop it before making the video longer than planned.
  if (need.reduce((a, b) => a + b, 0) > targetSec) need = needed(0);
  const needTotal = need.reduce((a, b) => a + b, 0);
  if (needTotal >= targetSec) return scenes.map((s, i) => ({ ...s, durationSec: need[i]! }));
  const room = scenes.map((s, i) => Math.max(0, s.durationSec - need[i]!));
  const roomTotal = room.reduce((a, b) => a + b, 0);
  const spare = targetSec - needTotal;
  const out = scenes.map((s, i) => ({
    ...s,
    durationSec: need[i]! + Math.floor((roomTotal > 0 ? (spare * room[i]!) / roomTotal : spare / scenes.length) * 2) / 2,
  }));
  const diff = targetSec - out.reduce((n, s) => n + s.durationSec, 0);
  const longest = out.reduce((best, s, i) => (s.durationSec > out[best]!.durationSec ? i : best), 0);
  out[longest]!.durationSec += diff;
  return out;
}
