/**
 * Copyright safety for scripts: everything the video says or shows as text is written fresh.
 *
 * Research pages are read to check facts, and facts themselves are free to use, but their wording
 * belongs to their authors. Each source keeps fingerprints of its wording (never the text), and a
 * script that repeats COPY_RUN_WORDS or more words in a row from one is rewritten once; if it still
 * copies, it is refused.
 */
import { copiedPassages } from '@avs/research-core';
import type { StructuredScript } from '@avs/shared-types';
import { z } from 'zod';

const Stored = z.object({ passages: z.array(z.string().max(64)).max(10_000) });
/** The wording fingerprints saved with a source (none for older sources or odd metadata). */
export function storedPassages(metadata: unknown): string[] {
  const r = Stored.safeParse(metadata);
  return r.success ? r.data.passages : [];
}

/** Added to every script request, manual or auto. */
export const ORIGINALITY_RULES = [
  'Write every line in your own words. Never copy sentences from the sources, books, articles, song lyrics, poems, film or TV scripts.',
  "Never reuse or describe other creators' videos, posts, captions, characters or catchphrases (YouTube, TikTok, Instagram or any other platform).",
  'Do not quote song lyrics or name copyrighted music to play; the video has narration only.',
];

/** Every piece of text the video speaks, shows or posts. */
export function scriptTexts(s: StructuredScript): string[] {
  return [
    s.title,
    s.hook,
    s.intro,
    ...s.keyPoints,
    ...s.scenes.flatMap((x) => [x.narration, x.onScreenText ?? '']),
    s.cta,
    s.ending,
    s.metadata.description,
    s.metadata.caption,
    s.metadata.thumbnailText,
  ].filter((t): t is string => typeof t === 'string' && t.length > 0);
}

/** Passages the script repeats word for word from a source; empty when it is all its own wording. */
export function copiedFromSources(s: StructuredScript, sourceHashes: ReadonlySet<string>): string[] {
  if (!sourceHashes.size) return [];
  return [...new Set(scriptTexts(s).flatMap((t) => copiedPassages(t, sourceHashes)))];
}

/** One more rule for the rewrite: the exact passages to say differently. */
/**
 * When facts are not checked against sources, the writer states only what it is sure of: the owner
 * reviews the finished video, and these rules keep shaky specifics out of it.
 */
export const CAREFUL_FACT_RULES = [
  'Facts were not checked against sources for this video: state only well-established, widely known facts you are certain of.',
  'Avoid exact numbers, dates, records, rankings, quotes and statistics unless they are common knowledge; prefer "about" and "many" over precise figures you are unsure of.',
  'Say nothing about living people, current events, prices or anything that changes over time; no medical, legal, financial or safety advice beyond common-sense tips.',
  'When unsure whether something is true, leave it out rather than guess.',
];

export function rewriteRule(copied: readonly string[]): string {
  return `Your last draft copied these passages from the sources word for word; say each fact in completely different words: ${copied
    .slice(0, 5)
    .map((c) => `"${c.slice(0, 160)}"`)
    .join('; ')}`;
}

export class CopiedWordingError extends Error {
  constructor(readonly passages: string[]) {
    super(
      `The script still repeats wording from a source after a rewrite (${passages.length} passage${passages.length === 1 ? '' : 's'}, e.g. “${(passages[0] ?? '').slice(0, 80)}…”). Write the script again, or edit those lines in your own words.`,
    );
  }
}
