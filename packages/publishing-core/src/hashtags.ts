/**
 * Phase 12 — hashtag suggestions and the export caption.
 *
 * Deterministic and free: no extra model call. Suggestions combine, in this order,
 *   1. the hashtags the script model wrote for this topic,
 *   2. tags built from the topic/title words,
 *   3. a few broad tags for the project category,
 *   4. the platform's own discovery tag (#shorts on YouTube, #reels on Instagram, #fyp on TikTok).
 * Nobody can promise "viral": this mixes specific tags (who the video is for) with broad ones (reach).
 *
 * Counts follow current platform behaviour: Instagram and TikTok cap posts at 5 hashtags (rolled out
 * Dec 2025), and YouTube ignores every hashtag on a video that has too many, so it gets at most 15.
 */
import type { Platform } from '@avs/shared-types';

export const RECOMMENDED_HASHTAGS: Record<Platform, number> = { YOUTUBE: 15, INSTAGRAM: 5, TIKTOK: 5 };

const PLATFORM_TAGS: Record<Platform, string[]> = {
  YOUTUBE: ['#shorts'],
  INSTAGRAM: ['#reels'],
  TIKTOK: ['#fyp'],
};

const CATEGORY_TAGS: Record<string, string[]> = {
  PRODUCTS: ['#review', '#specs'],
  ANIMALS_NATURE: ['#animals', '#nature', '#wildlife'],
  CHILDRENS_EDUCATION: ['#kidslearning', '#education', '#learnwithme'],
  SCIENCE_TECHNOLOGY: ['#science', '#technology', '#learnontiktok'],
  HISTORY_CULTURE: ['#history', '#culture'],
  ENTERTAINMENT_LIFESTYLE: ['#lifestyle', '#entertainment'],
  FICTION_STORYTELLING: ['#story', '#storytime'],
  OTHER: ['#didyouknow', '#learn'],
};

const STOPWORDS = new Set(
  (
    'a an and are about as at be by can could did do does for from get got had has have how i if in into is it its just ' +
    'make me more most my no not of on or our out over so some than that the their them then there these they this ' +
    'those to up us video was we what when where which who why will with you your fact facts surprising amazing ' +
    'things thing quick short top best ways way'
  ).split(' '),
);

/** "#Cat Facts!" → "#catfacts"; keeps letters and digits in any script (Devanagari included). */
export function normalizeHashtag(raw: string): string | null {
  const body = raw
    .normalize('NFKC')
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_]/gu, '');
  if (!body || /^\d+$/.test(body) || body.length > 40) return null;
  return `#${body}`;
}

/** Hashtags from the meaningful words of a topic: each word, plus the first two joined (#nightvision). */
export function topicHashtags(text: string): string[] {
  const words = text
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
  const out: string[] = [];
  if (words.length >= 2) out.push(`#${words[0]}${words[1]}`);
  out.push(...words.map((w) => `#${w}`));
  return out;
}

export interface HashtagInput {
  platform: Platform;
  topic: string;
  title?: string | null;
  category?: string | null;
  /** Hashtags written by the script model (may be messy). */
  scriptHashtags?: readonly string[];
  /** Hashtags the project always uses (project setting `hashtags`). */
  projectHashtags?: readonly string[];
}

export interface HashtagSuggestion {
  platform: Platform;
  /** Ready to use, best first, within the recommended count. */
  hashtags: string[];
  /** A few more to swap in. */
  alternatives: string[];
  recommended: number;
}

export function suggestHashtags(input: HashtagInput): HashtagSuggestion {
  const recommended = RECOMMENDED_HASHTAGS[input.platform];
  const pinned = PLATFORM_TAGS[input.platform];
  const ordered = [
    ...(input.projectHashtags ?? []),
    ...(input.scriptHashtags ?? []),
    ...topicHashtags(input.topic),
    ...topicHashtags(input.title ?? ''),
    ...(CATEGORY_TAGS[input.category ?? 'OTHER'] ?? CATEGORY_TAGS.OTHER!),
  ];
  const seen = new Set<string>(pinned);
  const pool: string[] = [];
  for (const raw of ordered) {
    const tag = normalizeHashtag(raw);
    // Other platforms' discovery tags are noise here (#shorts on TikTok, #fyp on YouTube).
    if (!tag || seen.has(tag) || Object.values(PLATFORM_TAGS).flat().includes(tag)) continue;
    seen.add(tag);
    pool.push(tag);
  }
  const room = recommended - pinned.length;
  return { platform: input.platform, hashtags: [...pool.slice(0, room), ...pinned], alternatives: pool.slice(room, room + 8), recommended };
}

/** The caption text for a manual upload: description, credits block, then hashtags on their own line. */
export function exportCaption(description: string, hashtags: readonly string[]): string {
  const tags = hashtags.join(' ');
  const body = description.trim();
  return body && tags ? `${body}\n\n${tags}` : body || tags;
}

export interface AutoPostInput {
  title: string;
  description: string;
  /** Short social caption from the script; preferred over the description on Instagram and TikTok. */
  caption?: string;
  topic: string;
  category?: string | null;
  scriptHashtags?: readonly string[];
  projectHashtags?: readonly string[];
}

/**
 * Auto-post metadata for one platform, all from the approved script: its title (YouTube's 100-character
 * limit), its description (YouTube) or caption (Instagram, TikTok), and the suggested hashtags.
 * Licence credits are added later by the publish request itself.
 */
export function autoPostMetadata(input: AutoPostInput, platform: Platform): { title: string; description: string; hashtags: string[] } {
  const title = (input.title.trim() || input.topic.trim() || 'New video').slice(0, 100);
  const body = platform === 'YOUTUBE' ? input.description : input.caption?.trim() || input.description;
  const hashtags = suggestHashtags({
    platform,
    topic: input.topic,
    title,
    category: input.category ?? null,
    scriptHashtags: input.scriptHashtags,
    projectHashtags: input.projectHashtags,
  }).hashtags;
  return { title, description: body.trim().slice(0, 4000), hashtags };
}
