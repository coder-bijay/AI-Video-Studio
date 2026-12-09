import type { VideoMode } from '@uvs/shared-types';
import type { ContentIntent } from '../understanding/intent.js';

/** What can be read from a free-text request; the API validates and stores it as the brief. */
export interface DetectedBrief {
  mode: VideoMode;
  durationSec: number | null;
  script: string;
  steps: string[];
  hook: string;
  cta: string;
  referenceUrl: string | null;
  productName: string | null;
  /** The user asked for the whole video without stopping (still gated by verification and approval). */
  autopilot: boolean;
  /** Why this mode was chosen, shown to the user so they can change it. */
  reason: string;
}

const AUTOPILOT =
  /\b(auto[- ]?pilot|automatically|end[- ]to[- ]end|all the way|without (asking|stopping)|(make|create|produce|render) (the |a )?(full|final|whole|complete) video)\b/i;
const RHYME =
  /\b(nursery\s+rhymes?|rhymes?|lullaby|sing[- ]?along|kids?'?\s+songs?|children'?s\s+songs?|toddler\s+songs?)\b/i;
const EXACT =
  /\b(exactly(\s+as\s+(written|given|below))?|word[- ]for[- ]word|verbatim|as\s+written|do\s*n[o']t\s+change|without\s+changing)\b/i;
const FOOTAGE =
  /\b(my|our|these|those|the\s+attached|uploaded)\s+(?:[\p{L}-]+\s+){0,2}(footage|clips?|photos?|pictures?|images?|videos?|shots?)\b/iu;
const PROMO =
  /\b(launch|showcase|promo(tion|tional)?|advert(isement)?|\bad\b|commercial|for\s+sale|buy|offer|price|product\s+video|features?\s+of|test\s+ride|unboxing)\b/i;
const PRODUCT_NOUN =
  /\b(bike|motorbike|motorcycle|scooter|car|suv|truck|ev|phone|smartphone|laptop|headphones?|earbuds|watch|camera|shoes?|sneakers?|product|app|gadget)\b/i;
const URL = /https?:\/\/[^\s)<>"']+/i;
const SCRIPT_MARK = /(?:^|\n)\s*(?:script|narration|voice[- ]?over)\s*[:-]\s*\n?([\s\S]+)/i;
const HOOK_MARK = /(?:^|\n)\s*hook\s*[:-]\s*(.+)/i;
const CTA_MARK = /(?:^|\n)\s*(?:cta|call\s+to\s+action)\s*[:-]\s*(.+)/i;
const STEP_LINE = /^\s*(?:\d{1,2}[.)]|[-*•]|step\s*\d+\s*[:.-]|scene\s*\d+\s*[:.-])\s*(.+)$/i;

/** Numbered or bulleted lines, in order (at least two, so a single dash is not a list). */
export function extractSteps(text: string): string[] {
  const steps = text
    .split(/\r?\n/)
    .map((l) => STEP_LINE.exec(l)?.[1]?.trim() ?? '')
    .filter((l) => l.length > 1)
    .map((l) => l.slice(0, 500));
  return steps.length >= 2 ? steps.slice(0, 30) : [];
}

const clean = (s: string | undefined) =>
  (s ?? '')
    .trim()
    .replace(/^["“]|["”]$/g, '')
    .slice(0, 300);

/**
 * Reads the video mode and brief from the user's own words (Phase 15). Pure and conservative: when in
 * doubt it says IDEA, the mode that adds everything itself. The user can always change it.
 */
export function detectBrief(
  prompt: string,
  intent?: Pick<ContentIntent, 'durationSec' | 'category' | 'entities' | 'contentType'>,
): DetectedBrief {
  const text = prompt.trim();
  const scriptMatch = SCRIPT_MARK.exec(text)?.[1]?.trim() ?? '';
  // A hook or CTA line inside the script block stays part of the script for EXACT_BRIEF.
  const script = scriptMatch.slice(0, 20_000);
  const steps = script ? [] : extractSteps(text);
  const referenceUrl = URL.exec(text)?.[0]?.slice(0, 500) ?? null;
  const base = {
    durationSec: intent?.durationSec ?? null,
    script,
    steps,
    hook: clean(HOOK_MARK.exec(text)?.[1]),
    cta: clean(CTA_MARK.exec(text)?.[1]),
    referenceUrl,
    productName: null as string | null,
    autopilot: AUTOPILOT.test(text),
  };

  if (EXACT.test(text) && script)
    return {
      ...base,
      mode: 'EXACT_BRIEF',
      reason: 'You asked for your script to be used exactly.',
    };
  if (
    RHYME.test(text) &&
    (intent?.category === 'CHILDRENS_EDUCATION' ||
      /\b(kids?|child|children|toddlers?|preschool|nursery)\b/i.test(text))
  )
    return {
      ...base,
      mode: 'KIDS_RHYME',
      reason: 'This reads like a rhyme or song for young children.',
    };
  if (FOOTAGE.test(text))
    return { ...base, mode: 'FOOTAGE', reason: 'You mentioned your own footage or photos.' };
  const productEntity = intent?.entities.find((e) => e.type === 'PRODUCT')?.name ?? null;
  if ((productEntity || PRODUCT_NOUN.test(text)) && PROMO.test(text))
    return {
      ...base,
      productName: productEntity,
      mode: 'PRODUCT',
      reason: 'This reads like a product showcase.',
    };
  if (script || steps.length || base.hook || base.cta || text.length > 600)
    return { ...base, mode: 'BRIEF', reason: 'You gave a script, steps or a detailed brief.' };
  return { ...base, mode: 'IDEA', reason: 'You gave an idea; the studio will write the rest.' };
}
