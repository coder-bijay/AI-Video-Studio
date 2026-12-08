import type { ScriptContext } from './context.js';
import type { Scene, ScriptContent } from './schema.js';

/** Fixed phrases for the keyless generator. Facts are never written here: they come from claims. */
const PHRASES = {
  en: {
    hook: (t: string) => `Ever wondered about ${t}?`,
    intro: (t: string) => `Here is what the evidence says about ${t}.`,
    cta: 'Follow for more short, checked facts.',
    ending: 'Thanks for watching.',
    story: 'And so the story goes on.',
  },
  ne: {
    hook: (t: string) => `के तपाईंले कहिल्यै ${t} बारे सोच्नुभएको छ?`,
    intro: (t: string) => `${t} बारे प्रमाणले के भन्छ, हेरौँ।`,
    cta: 'थप जाँचिएका तथ्यहरूका लागि फलो गर्नुहोस्।',
    ending: 'हेर्नुभएकोमा धन्यवाद।',
    story: 'र कथा यसरी अगाडि बढ्छ।',
  },
} as const;

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
const firstWords = (s: string, n: number) => {
  const w = s.split(/\s+/).filter(Boolean);
  return w.length > n ? `${w.slice(0, n).join(' ')}…` : s;
};
const hashtag = (s: string) => `#${s.replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 40)}`;

/** Spread the target duration over scenes by word count (at least 2 s each). */
export function distributeDurations(scenes: Scene[], target: number): Scene[] {
  const total = scenes.reduce((n, s) => n + Math.max(words(s.narration), 3), 0);
  return scenes.map((s) => ({
    ...s,
    durationSec: Math.max(2, Math.round((target * Math.max(words(s.narration), 3)) / total)),
  }));
}

/**
 * Keyless, deterministic script for local development and tests. Factual scenes quote verified
 * claims verbatim; nothing else states a fact.
 */
/** Topic without trailing punctuation, so templates can add their own. */
const bareTopic = (t: string) => t.trim().replace(/[\s?!.।]+$/u, '');

export function heuristicScript(ctx: ScriptContext): ScriptContent {
  const p = PHRASES[ctx.language];
  const topic = bareTopic(ctx.item.topic || ctx.item.title);
  const style = ctx.defaults.visualStyle || 'clean illustrated';
  const visual = (what: string) => `${style} style scene showing ${what}; no real people, no text`;
  const scene = (kind: Scene['kind'], narration: string, extra: Partial<Scene> = {}): Scene => ({
    kind,
    narration,
    onScreenText: firstWords(narration, 7),
    visualPrompt: visual(firstWords(narration, 12)),
    motionPrompt: kind === 'HOOK' ? 'slow push-in' : 'gentle pan',
    transition: kind === 'HOOK' ? 'NONE' : 'FADE',
    durationSec: 5,
    factual: false,
    claimIds: [],
    ...extra,
  });
  const cta = ctx.rules.style.callToAction || p.cta;
  const body = ctx.claims.map((c) =>
    c.type === 'FACTUAL'
      ? scene('POINT', c.text, { factual: true, claimIds: [c.id] })
      : scene('POINT', c.text || p.story),
  );
  const scenes = distributeDurations(
    [
      scene('HOOK', p.hook(topic)),
      scene('INTRO', p.intro(topic)),
      ...body,
      scene('CTA', cta),
      scene('ENDING', p.ending),
    ],
    ctx.defaults.durationSec,
  );
  const keyPoints = ctx.claims
    .filter((c) => c.type === 'FACTUAL')
    .map((c) => firstWords(c.text, 14));
  const tags = [topic, ctx.item.category.replace(/_/g, ' '), ctx.defaults.channelName]
    .filter(Boolean)
    .map(hashtag)
    .filter((t) => t.length > 1);
  return {
    language: ctx.language,
    title: ctx.item.title,
    hook: p.hook(topic),
    intro: p.intro(topic),
    keyPoints,
    scenes,
    cta,
    ending: p.ending,
    metadata: {
      title: ctx.item.title.slice(0, 100),
      description: [p.intro(topic), ...keyPoints.map((k) => `• ${k}`)].join('\n').slice(0, 5000),
      caption: `${p.hook(topic)} ${tags.join(' ')}`.slice(0, 2200),
      hashtags: [...new Set(tags)],
      thumbnailText: firstWords(ctx.item.title, 5).slice(0, 60),
    },
  };
}

/**
 * Keyless "translation": structure is copied exactly; fixed phrases switch language, while
 * factual narration stays in the source language because no translator is configured.
 * The caller marks such versions for review.
 */
export function heuristicTranslate(
  source: ScriptContent,
  target: 'en' | 'ne',
  topic: string,
): ScriptContent {
  const p = PHRASES[target];
  topic = bareTopic(topic);
  const fixed: Partial<Record<Scene['kind'], string>> = {
    HOOK: p.hook(topic),
    INTRO: p.intro(topic),
    ENDING: p.ending,
  };
  return {
    ...source,
    language: target,
    hook: p.hook(topic),
    intro: p.intro(topic),
    ending: p.ending,
    scenes: source.scenes.map((s) => {
      const narration = fixed[s.kind] ?? s.narration;
      return { ...s, narration, onScreenText: firstWords(narration, 7) };
    }),
    metadata: {
      ...source.metadata,
      caption: `${p.hook(topic)} ${source.metadata.hashtags.join(' ')}`,
    },
  };
}
