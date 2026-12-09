/**
 * Runtime validation shared by web forms (React Hook Form + Zod) and the API.
 * One schema per request body so client and server can never drift.
 */
import { z } from 'zod';
export { readableIssue, readableIssues } from './readable';

/** Longest idea or pasted script accepted (a full 60–90 s script with notes is ~8,000 characters). */
export const PROMPT_MAX = 20_000;
import {
  ContentCategory,
  EvidenceRelation,
  EXTRA_FORMAT_IDS,
  isCreatorPlatformUrl,
  LANGUAGE_CODES,
  Platform,
  SourceType,
  MUSIC_MOODS,
  TEMPLATE_IDS,
} from '@avs/shared-types';

export const Lang = z.enum(LANGUAGE_CODES);
/** Extra frames rendered from the same revision as the main file, approved together with it. */
export const ExtraFormatsSchema = z
  .array(z.enum(EXTRA_FORMAT_IDS as [string, ...string[]]))
  .max(EXTRA_FORMAT_IDS.length)
  .transform((a) => [...new Set(a)]);

export const LoginSchema = z.object({ email: z.string().email('Enter a valid email address'), password: z.string().min(1, 'Enter your password') });

export const PageQuery = z.object({
  cursor: z.string().optional(),
  take: z.coerce.number().int().min(1).max(100).default(20),
});
export type PageQuery = z.infer<typeof PageQuery>;

/* Phase 2 */
/** Project fields without defaults. Patches build on this: under Zod 4 a default inside a
 * partial() still fills in, so a patch built from ProjectSchema would reset category,
 * languages and settings on every rename. */
const ProjectFields = z.object({
  name: z.string().trim().min(1, 'Give the project a name').max(120, 'Keep the name under 120 characters'),
  description: z.string().max(2000).optional(),
  category: z.nativeEnum(ContentCategory),
  /** A select's "None" option posts '' — treat it as no profile, not as an id. */
  audienceProfileId: z.preprocess((v) => (v === '' ? null : v), z.string().min(1).nullable().optional()),
  defaultLanguage: Lang,
  languages: z.array(Lang).min(1),
  tone: z.string().max(200).optional(),
  visualStyle: z.string().max(500).optional(),
  settings: z.record(z.string(), z.unknown()),
});
export const ProjectSchema = ProjectFields.extend({
  category: ProjectFields.shape.category.default('OTHER'),
  defaultLanguage: Lang.default('en'),
  languages: ProjectFields.shape.languages.default(['en']),
  settings: ProjectFields.shape.settings.default({}),
});
export const ProjectPatchSchema = ProjectFields.partial().extend({ status: z.enum(['ACTIVE', 'ARCHIVED']).optional() });
/** Permanent project deletion: the owner types the project's name, so a stray click cannot erase it. */
export const DeleteProjectSchema = z.object({ confirmName: z.string().trim().min(1).max(200) }).strict();
/** Deleting one video for good needs an explicit yes. */
export const DeleteVideoSchema = z.object({ confirm: z.literal(true, { message: 'Confirm that you want to delete this video' }) }).strict();

export const MotorcycleSchema = z.object({
  make: z.string().min(1).max(80),
  model: z.string().min(1).max(80),
  year: z.number().int().min(1885).max(2100).optional(),
  specifications: z.array(z.object({ key: z.string().min(1).max(80), value: z.string().min(1).max(200), unit: z.string().max(20).optional() })).default([]),
});

/* Phase 3 */
export const RuleSetSchema = z.object({
  name: z.string().min(1).max(120),
  rules: z.array(z.string().min(1).max(500)).min(1),
  active: z.boolean().default(true),
});
export const RuleOverrideSchema = z.object({
  ruleSetId: z.string(),
  override: z.record(z.string(), z.unknown()),
});
export const AudienceSchema = z
  .object({
    name: z.string().min(1).max(120),
    ageMin: z.number().int().min(0).max(120).optional(),
    ageMax: z.number().int().min(0).max(120).optional(),
    readingLevel: z.string().max(60).optional(),
    tone: z.string().max(200).optional(),
    visualGuidance: z.string().max(1000).optional(),
    safetyRules: z.array(z.string().max(300)).default([]),
  })
  .refine((a) => a.ageMin === undefined || a.ageMax === undefined || a.ageMin <= a.ageMax, 'ageMin must be ≤ ageMax');

/** Background music for a video idea: off, a mood for a track the app makes, or the owner's own audio upload. */
export const MusicChoiceSchema = z.union([
  z.object({ off: z.literal(true) }).strict(),
  z.object({ mood: z.enum(MUSIC_MOODS) }).strict(),
  z.object({ assetId: z.string().min(1).max(64) }).strict(),
]);
export type MusicChoice = z.infer<typeof MusicChoiceSchema>;

/* Phase 4 */
export const CreateContentItemSchema = z
  .object({
    prompt: z.string().trim().min(3).max(PROMPT_MAX),
    languages: z.array(Lang).min(1).optional(),
    targetDurationSec: z.number().int().min(10).max(600).optional(),
    attachmentAssetIds: z.array(z.string()).max(30).default([]),
    /** MANUAL: you run each step. AUTO: facts, script, media and render run by themselves up to review. */
    mode: z.enum(['MANUAL', 'AUTO']).default('MANUAL'),
    /** AUTO: after approval, offer "Approve and post to all linked accounts". */
    autoPost: z.boolean().default(false),
    /** AUTO needs the owner's safety attestation up front (manual mode ticks it in the Fact-check step). */
    safetyConfirmed: z.boolean().default(false),
    /** Check facts against sources before the script (slower). Off: the AI writes the facts itself. */
    factCheck: z.boolean().default(false),
    /** The prompt is a finished script: keep its words, split it into scenes (no AI rewrite). */
    ownScript: z.boolean().default(false),
    /** With fact check on: check every fact (ALL) or only the key figures: specs, prices, dates (KEY, faster). */
    factScope: z.enum(['ALL', 'KEY']).default('ALL'),
    /** Also render these frames (square, landscape) from every revision, approved together. */
    extraFormats: ExtraFormatsSchema.default([]),
    /** Background music: omitted = auto (the brief's Music line or the video's mood), or off / a mood / the owner's own track. */
    music: MusicChoiceSchema.optional(),
  })
  .refine((b) => b.mode !== 'AUTO' || b.safetyConfirmed, {
    message: 'Auto mode needs you to confirm the video is safe, suits the audience, is original and you have the rights',
    path: ['safetyConfirmed'],
  });

/** Turn auto mode on (or resume it after it stopped). */
export const StartAutopilotSchema = z
  .object({
    autoPost: z.boolean().optional(),
    safetyConfirmed: z.literal(true, { message: 'Confirm the safety review to use auto mode' }),
  })
  .strict();

/** Post the approved revision to every linked account (or one channel's). Still needs explicit confirmation. */
export const PublishAllSchema = z
  .object({
    privacy: z.enum(['public', 'unlisted', 'private']).default('public'),
    channelId: z.string().min(1).max(64).optional(),
    /** Platforms to leave out (manual choice in the dialog). */
    skipAccountIds: z.array(z.string().min(1).max(64)).max(50).default([]),
    confirm: z.literal(true),
  })
  .strict();
export const PatchContentItemSchema = z.object({
  topic: z.string().max(200).optional(),
  languages: z.array(Lang).min(1).optional(),
  safetyChecked: z.boolean().optional(),
  /** Turn checking facts against sources on or off for the next script. */
  factCheck: z.boolean().optional(),
  /** Which facts the next fact check covers: every fact (ALL) or only the key figures (KEY). */
  factScope: z.enum(['ALL', 'KEY']).optional(),
  /** Extra frames for the next render. */
  extraFormats: ExtraFormatsSchema.optional(),
  /** Length for the next script; null goes back to the project's setting. Existing scripts are unchanged. */
  targetDurationSec: z.number().int().min(10).max(600).nullable().optional(),
  /** The owner's own photos/clips for this video, in scene order (replaces the list). */
  mediaAssetIds: z.array(z.string().min(1)).max(30).optional(),
});
export const CONTENT_ITEM_STATUSES = [
  'DRAFT',
  'CLASSIFIED',
  'RESEARCHING',
  'VERIFYING',
  'READY_FOR_SCRIPT',
  'SCRIPTED',
  'PRODUCING',
  'IN_REVIEW',
  'APPROVED',
  'PUBLISHED',
] as const;
/** Phase 2 — the video library across projects. */
export const LibraryQuery = PageQuery.extend({
  q: z.string().trim().max(200).optional(),
  status: z.enum(CONTENT_ITEM_STATUSES).optional(),
  projectId: z.string().min(1).optional(),
});
/** Start a new idea from an existing one; anything left out is copied. Nothing verified or approved carries over. */
export const RecreateContentItemSchema = z.object({
  prompt: z.string().trim().min(3).max(PROMPT_MAX).optional(),
  projectId: z.string().min(1).optional(),
  languages: z.array(Lang).min(1).optional(),
  targetDurationSec: z.number().int().min(10).max(600).nullable().optional(),
  mediaAssetIds: z.array(z.string().min(1)).max(30).optional(),
});
export const MessageSchema = z.object({ content: z.string().trim().min(1).max(PROMPT_MAX) });

/* Phase 5 */
const NOT_FROM_PLATFORMS = 'Use the original source (an encyclopedia, news site or official page), not a YouTube, TikTok, Instagram or other social post';
export const AddEvidenceSchema = z.object({
  claimId: z.string(),
  url: z
    .string()
    .url()
    .refine((u) => /^https?:\/\//i.test(u), 'Only http(s) URLs')
    .refine((u) => !isCreatorPlatformUrl(u), NOT_FROM_PLATFORMS),
  title: z.string().min(1).max(300),
  publisher: z.string().min(1).max(200),
  author: z.string().max(200).optional(),
  publishedAt: z.coerce.date().optional(),
  type: z.nativeEnum(SourceType),
  relation: z.nativeEnum(EvidenceRelation),
  summary: z.string().min(1).max(1000),
  locator: z.string().max(200).optional(),
});
export const ExcludeSourceSchema = z.object({ reason: z.string().trim().min(3).max(500), excluded: z.boolean().default(true) });

/* Phase 6 */
export const PatchClaimSchema = z.object({ text: z.string().min(3).max(500).optional(), mandatory: z.boolean().optional() });
export const ReviewSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('APPROVE'), rationale: z.string().trim().min(3) }),
  z.object({ decision: z.literal('REJECT'), rationale: z.string().trim().min(3) }),
  z.object({ decision: z.literal('REMOVE'), rationale: z.string().trim().min(3) }),
  z.object({ decision: z.literal('REWORD'), rationale: z.string().trim().min(3), newText: z.string().min(3).max(500) }),
]);

/* Phase 7 */
export const GenerateScriptSchema = z.object({ language: Lang.default('en') });

/* Phase 8 */
export const UploadUrlSchema = z.object({
  projectId: z.string(),
  mimeType: z.string(),
  size: z.number().int().positive(),
  license: z.string().max(200).optional(),
  sourceUrl: z
    .string()
    .url()
    .refine((u) => !isCreatorPlatformUrl(u), 'Media taken from YouTube, TikTok, Instagram or other social platforms belongs to its creator and can’t be used')
    .optional(),
  tags: z.array(z.string().max(40)).max(20).default([]),
});
/** Phase 8 — stock image search (Openverse) and import by id (never by URL). */
export const StockSearchSchema = z.object({
  q: z.string().trim().min(2, 'Type at least 2 characters').max(200),
  page: z.coerce.number().int().min(1).max(20).default(1),
  orientation: z.enum(['tall', 'wide', 'square']).optional(),
  /** "1": only CC0 / Public Domain Mark works from curated sources (no credit needed, nothing to claim). */
  publicDomain: z.enum(['0', '1']).default('1'),
});
export const StockImportSchema = z.object({
  projectId: z.string().min(1),
  provider: z.literal('openverse').default('openverse'),
  externalId: z.string().uuid('Unknown image'),
  /** Ignored: imports are always public domain only (docs/media-rights.md); kept for older clients. */
  publicDomainOnly: z.boolean().default(true),
});
/** Matching media for one scene: the owner's own (by tags) and public domain photos. */
export const StockSuggestSchema = z
  .object({
    projectId: z.string().min(1),
    sceneText: z.string().trim().min(1, 'Describe the scene first').max(1000),
    topic: z.string().trim().max(300).default(''),
    exclude: z.array(z.string().uuid()).max(100).default([]),
  })
  .strict();
/** Let the app pick a public domain photo for one scene (scene editor's "New free photo"). */
export const StockAutoPickSchema = z
  .object({
    projectId: z.string().min(1),
    sceneText: z.string().trim().max(1000).default(''),
    topic: z.string().trim().max(300).default(''),
    /** Works already tried for this scene, so each press gives a different photo. */
    exclude: z.array(z.string().uuid()).max(100).default([]),
  })
  .strict()
  .refine((b) => b.sceneText.length > 0 || b.topic.length > 0, { message: 'Describe the scene first' });
export const ConfirmUploadSchema = z.object({ assetId: z.string(), checksum: z.string().regex(/^[a-f0-9]{64}$/) });
/** Spoken-form replacements: "GIF" → "jif". Keys are whole words or phrases. */
export const PronunciationSchema = z
  .record(z.string().trim().min(1).max(60), z.string().trim().min(1).max(100))
  .refine((m) => Object.keys(m).length <= 100, 'At most 100 pronunciation entries');
const VoiceId = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9_-]+$/, 'Invalid voice id');
/** ElevenLabs speed range. Kept in step with PACE_MIN/PACE_MAX in @avs/ai-core. */
const Pace = z.number().min(0.7).max(1.2);

/** Optional mark in a bottom corner: short text (a channel name) or one of the owner's images as a logo. */
export const WatermarkSchema = z
  .object({
    text: z.string().trim().min(1).max(40).optional(),
    logoAssetId: z.string().min(1).max(64).optional(),
    corner: z.enum(['bottom-right', 'bottom-left']).default('bottom-right'),
  })
  .strict()
  .refine((w) => w.text || w.logoAssetId, { message: 'Add watermark text or pick a logo image', path: ['text'] });
/** The project's default watermark (also used by auto mode); null removes it. */
export const ProjectWatermarkSchema = z.object({ watermark: WatermarkSchema.nullable() }).strict();

/** Project default voice, stored at Project.settings.voice. */
export const VoiceSettingsSchema = z.object({
  voiceId: VoiceId,
  pace: Pace.default(1),
  pronunciation: PronunciationSchema.default({}),
});
/** Per content item: every field optional (inherit); `null` body clears the item override. */
export const ContentItemVoiceSchema = z
  .object({ voiceId: VoiceId.optional(), pace: Pace.optional(), pronunciation: PronunciationSchema.optional() })
  .nullable();
/** Kids' voices from the provider's library, for one language. */
export const KidsVoicesQuerySchema = z.object({ language: Lang.default('en') });
/** Adds one of the listed kids' library voices to the provider account. */
export const AddKidsVoiceSchema = z.object({ voiceId: VoiceId, ownerPublicId: z.string().trim().min(1).max(100), language: Lang.default('en') }).strict();

export const VoicePreviewSchema = z.object({
  voiceId: VoiceId,
  pace: Pace.default(1),
  pronunciation: PronunciationSchema.default({}),
  language: Lang.default('en'),
  text: z.string().trim().min(1).max(300).optional(),
  /** Attributes the (billed) preview to a project in usage tracking. */
  projectId: z.string().optional(),
});

/* Phase 9/10 */
export const SceneEditSchema = z.object({
  scenes: z
    .array(
      z.object({
        order: z.number().int().min(1),
        durationSec: z.number().positive().max(120).optional(),
        narration: z.string().max(1000).optional(),
        onScreenText: z.string().max(200).optional(),
        visualPrompt: z.string().max(1000).optional(),
        motionPrompt: z.string().max(1000).optional(),
        transition: z.string().max(50).optional(),
        mode: z.enum(['AI_IMAGE', 'AI_ANIMATION', 'TEMPLATE_MOTION', 'USER_ASSET']).optional(),
        assetId: z.string().nullable().optional(),
      }),
    )
    .min(1),
  /** same: render this revision again in place (only while it is not approved or posted); new: a new revision. */
  target: z.enum(['new', 'same']).default('new'),
});
export const DecisionSchema = z.object({ notes: z.string().max(2000).optional() });

/** Phase 9 — render options chosen when a script version is turned into a video. */
export const RenderOptionsSchema = z
  .object({
    template: z.enum(TEMPLATE_IDS).default('clean'),
    captions: z.boolean().default(true),
    titleCard: z.boolean().default(true),
    /** Place the video idea's own photos/clips onto its scenes, in order. */
    useItemMedia: z.boolean().default(true),
    /** same: replace this script version's latest revision (only while it is not approved or posted); new: add one. */
    target: z.enum(['new', 'same']).default('new'),
    /** Optional watermark for the whole video; null = none. */
    watermark: WatermarkSchema.nullable().default(null),
    /** Background music under the narration; null = none. */
    music: MusicChoiceSchema.nullable().default(null),
    /** Extra frames for this render; omitted = the video idea's own choice. */
    extraFormats: ExtraFormatsSchema.optional(),
  })
  .strict();

/* Phase 12 */
export const PublishSchema = z.object({
  platform: z.nativeEnum(Platform),
  socialAccountId: z.string(),
  title: z.string().min(1).max(100),
  description: z.string().max(5000).default(''),
  hashtags: z.array(z.string().max(60)).max(30).default([]),
  privacy: z.enum(['public', 'unlisted', 'private']).default('private'),
  /** Media-library image to set as the custom thumbnail, where the platform supports it. */
  thumbnailAssetId: z.string().min(1).max(64).optional(),
  /** Which file to post: null = the main video, or one of the extra frames rendered with it. */
  format: z
    .enum(EXTRA_FORMAT_IDS as [string, ...string[]])
    .nullable()
    .default(null),
  /** Explicit final confirmation is required for every publish/schedule action. */
  confirm: z.literal(true),
});
export const ScheduleSchema = PublishSchema.extend({
  scheduledAt: z.coerce.date().refine((d) => d.getTime() > Date.now(), 'Must be in the future'),
});

/** Per-platform metadata limits, checked before a publish job is accepted. */
export const PLATFORM_LIMITS: Record<Platform, { title: number; description: number; hashtags: number }> = {
  YOUTUBE: { title: 100, description: 5000, hashtags: 15 },
  INSTAGRAM: { title: 0, description: 2200, hashtags: 30 },
  TIKTOK: { title: 0, description: 2200, hashtags: 30 },
};
export function checkPlatformMetadata(p: Platform, m: { title: string; description: string; hashtags: string[] }): string[] {
  const l = PLATFORM_LIMITS[p];
  const issues: string[] = [];
  if (l.title && m.title.length > l.title) issues.push(`Title exceeds ${l.title} characters`);
  if (m.description.length > l.description) issues.push(`Description exceeds ${l.description} characters`);
  if (m.hashtags.length > l.hashtags) issues.push(`More than ${l.hashtags} hashtags`);
  return issues;
}

/* Channels: a named set of social accounts (one per platform) posting for one brand. */
export const ChannelSchema = z.object({ name: z.string().trim().min(1).max(60) }).strict();
/** Put an account in a channel, or take it out (null). */
export const AccountChannelSchema = z.object({ channelId: z.string().min(1).max(64).nullable() }).strict();
/** Optional channel the newly connected account joins. */
export const ConnectAccountSchema = z
  .object({ channelId: z.string().min(1).max(64).optional() })
  .strict()
  .default({});

/** Developer-app keys an owner pastes on the Social accounts page (stored encrypted, never returned). */
export const AppCredentialsSchema = z
  .object({
    clientId: z.string().trim().min(4).max(300).regex(/^\S+$/, 'No spaces'),
    clientSecret: z.string().trim().min(4).max(500).regex(/^\S+$/, 'No spaces'),
  })
  .strict();
