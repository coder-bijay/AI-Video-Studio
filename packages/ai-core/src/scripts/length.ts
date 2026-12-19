import { MAX_SCENES } from '@uvs/shared-types';
import type { ScriptContext } from './context.js';
import type { ScriptContent } from './schema.js';

/** Narration pace used when a scene's length follows its words (about 150 words a minute). */
export const WORDS_PER_SECOND = 2.5;
/** From this length on a video is long: it gets chapters and more time to write. */
export const LONG_VIDEO_SEC = 120;
/** Saying less than this share of the target is too short. */
const SHORT_OF_TARGET = 0.75;

const countWords = (s: string) => s.split(/\s+/).filter(Boolean).length;
const asciiDigits = (s: string) => s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));

const AMOUNT =
  '(\\d{1,3}(?:\\.\\d+)?)\\s*-?\\s*(seconds?|secs?|s|minutes?|mins?|m|सेकेन्ड|सेकेण्ड|मिनेट|मिनट)';
const END = '(?![\\p{L}\\p{M}])';
const VIDEO =
  '(?:long|videos?|shorts?|reels?|clips?|explainers?|stor(?:y|ies)|documentar(?:y|ies)|scripts?|lessons?|episodes?|songs?|rhymes?|लामो|भिडियो|कथा|गीत)';
/** "a 5-minute kids video", "3 मिनेटको भिडियो", "90 seconds long" */
const BEFORE_VIDEO = new RegExp(
  `${AMOUNT}(?:को)?${END}[\\s-]+(?:[\\p{L}\\p{M}-]+\\s+){0,2}?${VIDEO}${END}`,
  'iu',
);
/** "length: 3 minutes", "lasting about 2 min", "video of 90 seconds" */
const AFTER_LENGTH = new RegExp(
  `(?:length|duration|lasting|lasts?|videos?\\s+of|keep it (?:to|under)|लम्बाइ|अवधि)\\s*(?:is|should be|:|-)?\\s*(?:about|around|under|~)?\\s*${AMOUNT}${END}`,
  'iu',
);
/** "How bees make honey, about 45 seconds" */
const AT_END = new RegExp(
  `[,;(.\\n–—-]\\s*(?:about|around|~|करिब)?\\s*${AMOUNT}${END}\\s*\\)?[.!]?\\s*$`,
  'iu',
);

/**
 * The video length the person wrote in the request, in seconds. Times that belong to the topic
 * ("boil the eggs for 10 minutes") are not lengths, so a time counts only next to a word for the
 * video, after a word for length, or on its own at the end.
 */
export function requestedSeconds(text: string): number | null {
  const t = asciiDigits(text.trim());
  for (const re of [BEFORE_VIDEO, AFTER_LENGTH, AT_END]) {
    const m = re.exec(t);
    if (!m?.[1] || !m[2]) continue;
    const n = Math.round(Number(m[1]) * (/^(m|मि)/i.test(m[2]) ? 60 : 1));
    if (n >= 10 && n <= 600) return n;
  }
  return null;
}

/** How long the narration takes to say. */
export const spokenSeconds = (c: Pick<ScriptContent, 'scenes'>) =>
  c.scenes.reduce((n, s) => n + countWords(s.narration), 0) / WORDS_PER_SECOND;

/** Modes whose length the writer decides (the others follow the person's words or clips). */
const writerSetsLength = (ctx: ScriptContext) =>
  ctx.mode !== 'EXACT_BRIEF' && ctx.mode !== 'FOOTAGE';

/** The length in words and scenes: models hold to a word count far better than to seconds. */
export function lengthInstruction(ctx: ScriptContext): string {
  if (!writerSetsLength(ctx)) return '';
  const sec = ctx.defaults.durationSec;
  const words = Math.round((sec * WORDS_PER_SECOND * 0.92) / 5) * 5;
  const scenes = Math.min(MAX_SCENES, Math.max(4, Math.round(sec / 8)));
  const base = `\nLength: all narration together is about ${String(words)} words (spoken at ${String(WORDS_PER_SECOND)} words a second), in about ${String(scenes)} scenes. Fewer words make the video too short.`;
  if (sec < LONG_VIDEO_SEC) return base;
  const chapters = Math.min(10, Math.max(3, Math.round(sec / 50)));
  return `${base}\nThis is a long video: plan about ${String(chapters)} chapters, each at least 20 seconds, that build on each other without repeating. Set "chapter" to a short title on the first scene of each chapter (the first scene of the video too) and to null on the others. A listed item may take several POINT scenes.`;
}

/** True when the script says clearly less than the asked length and the writer could say more. */
export const isTooShort = (c: ScriptContent, ctx: ScriptContext) =>
  writerSetsLength(ctx) && spokenSeconds(c) < ctx.defaults.durationSec * SHORT_OF_TARGET;

/** More words may be asked for only where they need no new verified claims. */
export const canLengthen = (ctx: ScriptContext) =>
  ctx.factCheck === false || ctx.item.contentType === 'FICTIONAL';

/** A long script takes the AI longer to write; undefined keeps the usual limits. */
export const scriptTimeoutMs = (targetSec: number): number | undefined =>
  targetSec < LONG_VIDEO_SEC ? undefined : Math.min(240_000, 60_000 + targetSec * 400);

/** Long videos: a scene planned far past its words would be silence, so it is shortened. */
export function withoutSilence(c: ScriptContent): ScriptContent {
  return {
    ...c,
    scenes: c.scenes.map((s) => {
      const spoken = countWords(s.narration) / WORDS_PER_SECOND;
      const most = Math.ceil(Math.max(spoken * 1.6, spoken + 2.5, 3));
      return s.assetId || s.durationSec <= most ? s : { ...s, durationSec: most };
    }),
  };
}

/** The longest one clip is held when nobody asked for a length. */
export const MAX_CLIP_SCENE_SEC = 12;

/**
 * Footage: a scene planned longer than its clip would loop it, and one as long as the clip leaves
 * no best part to choose. Scenes are shortened to the clip (12 s at most), never below what their
 * narration needs.
 */
export function fitClipScenes(
  c: ScriptContent,
  assets: readonly { id: string; kind: string; durationSec: number | null }[],
): ScriptContent {
  const clips = new Map(assets.flatMap((a) => (a.kind === 'VIDEO' ? [[a.id, a] as const] : [])));
  return {
    ...c,
    scenes: c.scenes.map((s) => {
      const clip = s.assetId ? clips.get(s.assetId) : undefined;
      if (!clip) return s;
      const most = Math.max(
        2,
        Math.min(MAX_CLIP_SCENE_SEC, clip.durationSec ?? MAX_CLIP_SCENE_SEC),
        Math.ceil(countWords(s.narration) / WORDS_PER_SECOND + 1),
      );
      return s.durationSec <= most ? s : { ...s, durationSec: most };
    }),
  };
}
