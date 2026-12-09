import type { ScriptContent } from './api';
import { applyQuickEdit } from './quick-edits';
import {
  addSceneAfter,
  deleteScene,
  duplicateScene,
  MAX_SCENE_SEC,
  MAX_SCENES,
  MIN_SCENE_SEC,
  moveScene,
  setSceneDuration,
} from './timeline';

/**
 * "Tell the editor" (P24-06): plain instructions such as "delete scene 3, make scene 2 5 seconds
 * and use fades" become the same edits as the buttons, in order, as one undo step. It is a small
 * rule-based reader, not an AI: it never invents words, and anything it does not understand is
 * reported back instead of guessed.
 */
export const COPILOT_EXAMPLES = [
  'delete scene 3',
  'move scene 4 to the start',
  'make scene 2 6 seconds',
  'swap scenes 1 and 2',
  'use fade transitions',
  'calm music',
  'warm look on scene 1',
  'scene 2 text: Try this at home',
  'add a whoosh to scene 3',
  'faster',
] as const;

export type CopilotResult =
  { ok: true; content: ScriptContent; done: string[] } | { ok: false; error: string };

type Scene = ScriptContent['scenes'][number];
type Step = { content: ScriptContent; done: string } | { error: string };

const TRANSITION_WORDS: Record<string, Scene['transition']> = {
  cut: 'CUT',
  cuts: 'CUT',
  fade: 'FADE',
  fades: 'FADE',
  slide: 'SLIDE',
  slides: 'SLIDE',
  zoom: 'ZOOM',
  zooms: 'ZOOM',
};
const MOODS = ['calm', 'upbeat', 'playful', 'epic', 'corporate'] as const;
const SHADE_WORDS = ['warm', 'cool', 'vintage', 'vignette', 'bright', 'dusk'] as const;
const SFX_WORDS = ['whoosh', 'pop', 'chime', 'ding', 'sparkle', 'drum'] as const;
const ORDINALS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
};

const SCENE = String.raw`(?:the\s+)?(?:(\d{1,2})|(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last))(?:\s+scene)?`;
const SCENE_REF = String.raw`(?:scene\s+(\d{1,2})|${SCENE})`;

/** 0-based index of a scene given as a number or a word ("first", "last"), or an error. */
function sceneAt(
  c: ScriptContent,
  n: string | undefined,
  word: string | undefined,
): { i: number } | { error: string } {
  const count = c.scenes.length;
  const one = n ? Number(n) : word === 'last' ? count : word ? (ORDINALS[word] ?? 0) : 0;
  if (one < 1 || one > count)
    return {
      error: `There is no scene ${String(one || n || word)}; this script has ${String(count)}.`,
    };
  return { i: one - 1 };
}

/** A `SCENE_REF` match starting at group `at` (three groups: number, number, word). */
const sceneIndex = (c: ScriptContent, m: RegExpMatchArray, at: number) =>
  sceneAt(c, m[at] ?? m[at + 1], m[at + 2]);

const sec = (n: number) =>
  Math.min(MAX_SCENE_SEC, Math.max(MIN_SCENE_SEC, Math.round(n * 10) / 10));
const s1 = (i: number) => `scene ${String(i + 1)}`;
const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const mapScene = (c: ScriptContent, i: number, patch: Partial<Scene>): ScriptContent => ({
  ...c,
  scenes: c.scenes.map((s, j) => (j === i ? { ...s, ...patch } : s)),
});

interface Rule {
  re: RegExp;
  run: (c: ScriptContent, m: RegExpMatchArray) => Step;
}

const withScene = (
  c: ScriptContent,
  m: RegExpMatchArray,
  at: number,
  fn: (i: number) => Step,
): Step => {
  const r = sceneIndex(c, m, at);
  return 'error' in r ? r : fn(r.i);
};

const RULES: Rule[] = [
  {
    re: new RegExp(String.raw`^(?:delete|remove|drop|cut)\s+${SCENE_REF}$`),
    run: (c, m) =>
      withScene(c, m, 1, (i) =>
        c.scenes.length <= 1
          ? { error: 'A script needs at least one scene.' }
          : { content: deleteScene(c, i), done: `Deleted ${s1(i)}` },
      ),
  },
  {
    re: new RegExp(String.raw`^(?:duplicate|copy|repeat)\s+${SCENE_REF}$`),
    run: (c, m) =>
      withScene(c, m, 1, (i) =>
        c.scenes.length >= MAX_SCENES
          ? { error: `A script has at most ${String(MAX_SCENES)} scenes.` }
          : { content: duplicateScene(c, i), done: `Duplicated ${s1(i)}` },
      ),
  },
  {
    re: new RegExp(
      String.raw`^(?:add|insert)\s+(?:a\s+|one\s+)?(?:new\s+)?scene\s+after\s+${SCENE_REF}$`,
    ),
    run: (c, m) =>
      withScene(c, m, 1, (i) =>
        c.scenes.length >= MAX_SCENES
          ? { error: `A script has at most ${String(MAX_SCENES)} scenes.` }
          : { content: addSceneAfter(c, i), done: `Added a scene after ${s1(i)}` },
      ),
  },
  {
    re: /^(?:add|insert)\s+(?:a\s+|one\s+)?(?:new\s+)?scene(?:\s+(?:at|to)\s+the\s+end)?$/,
    run: (c) =>
      c.scenes.length >= MAX_SCENES
        ? { error: `A script has at most ${String(MAX_SCENES)} scenes.` }
        : { content: addSceneAfter(c, c.scenes.length - 1), done: 'Added a scene at the end' },
  },
  {
    re: new RegExp(String.raw`^move\s+${SCENE_REF}\s+(up|down|earlier|later)$`),
    run: (c, m) =>
      withScene(c, m, 1, (i) => {
        const up = m[4] === 'up' || m[4] === 'earlier';
        const to = up ? i - 1 : i + 1;
        if (to < 0 || to >= c.scenes.length)
          return { error: `Scene ${String(i + 1)} is already ${up ? 'first' : 'last'}.` };
        return { content: moveScene(c, i, to), done: `Moved ${s1(i)} ${up ? 'up' : 'down'}` };
      }),
  },
  {
    re: new RegExp(
      String.raw`^move\s+${SCENE_REF}\s+to\s+(?:the\s+)?(?:(start|beginning|front|end)|(?:position\s+|place\s+)?(\d{1,2}))$`,
    ),
    run: (c, m) =>
      withScene(c, m, 1, (i) => {
        const where = m[4];
        const to = where
          ? where === 'end'
            ? c.scenes.length - 1
            : 0
          : Math.min(c.scenes.length, Math.max(1, Number(m[5]))) - 1;
        if (to === i) return { error: `Scene ${String(i + 1)} is already there.` };
        return {
          content: moveScene(c, i, to),
          done: `Moved ${s1(i)} to position ${String(to + 1)}`,
        };
      }),
  },
  {
    re: new RegExp(
      String.raw`^swap\s+(?:scenes?\s+)?${SCENE}\s+(?:and|with)\s+(?:scene\s+)?${SCENE}$`,
    ),
    run: (c, m) => {
      const first = sceneAt(c, m[1], m[2]);
      if ('error' in first) return first;
      const second = sceneAt(c, m[3], m[4]);
      if ('error' in second) return second;
      const [a, b] = [first.i, second.i];
      if (a === b) return { error: 'Choose two different scenes to swap.' };
      const [lo, hi] = a < b ? [a, b] : [b, a];
      // Move the later one up to the earlier place, then the earlier one down to the later.
      const moved = moveScene(moveScene(c, hi, lo), lo + 1, hi);
      return { content: moved, done: `Swapped ${s1(lo)} and ${s1(hi)}` };
    },
  },
  {
    re: new RegExp(
      String.raw`^(?:make|set|change)?\s*${SCENE_REF}\s+(?:to\s+|last\s+|lasts?\s+|be\s+)?(\d{1,3}(?:\.\d)?)\s*(?:s|sec|secs|seconds?)(?:\s+long)?$`,
    ),
    run: (c, m) =>
      withScene(c, m, 1, (i) => {
        const want = Number(m[4]);
        if (want < MIN_SCENE_SEC || want > MAX_SCENE_SEC)
          return {
            error: `A scene lasts between ${String(MIN_SCENE_SEC)} and ${String(MAX_SCENE_SEC)} seconds.`,
          };
        return {
          content: setSceneDuration(c, i, want),
          done: `Set ${s1(i)} to ${String(want)} s`,
        };
      }),
  },
  {
    re: new RegExp(String.raw`^make\s+${SCENE_REF}\s+(longer|shorter)$`),
    run: (c, m) =>
      withScene(c, m, 1, (i) => {
        const longer = m[4] === 'longer';
        const now = c.scenes[i]?.durationSec ?? 1;
        const next = sec(now * (longer ? 1.25 : 0.8));
        return {
          content: setSceneDuration(c, i, next),
          done: `Made ${s1(i)} ${longer ? 'longer' : 'shorter'} (${String(next)} s)`,
        };
      }),
  },
  {
    re: /^(?:make\s+(?:it|the\s+video|everything)\s+)?(?:shorter|tighter)$|^tighten(?:\s+it)?(?:\s+up)?$/,
    run: (c) => ({ content: applyQuickEdit(c, 'tighter'), done: 'Made it tighter' }),
  },
  {
    re: /^(?:make\s+(?:it|the\s+video|everything)\s+)?(?:faster|quicker|snappier)(?:\s+pace)?$|^speed\s+(?:it\s+)?up$/,
    run: (c) => ({ content: applyQuickEdit(c, 'faster'), done: 'Faster pace' }),
  },
  {
    re: /^(?:make\s+(?:it|the\s+video|everything)\s+)?(?:calmer|slower|gentler|softer)$|^slow\s+(?:it\s+)?down$/,
    run: (c) => ({ content: applyQuickEdit(c, 'calmer'), done: 'Calmer pace' }),
  },
  {
    re: /^(?:no|remove(?:\s+the)?|turn\s+off(?:\s+the)?|without)\s+music$/,
    run: (c) => ({ content: applyQuickEdit(c, 'noMusic'), done: 'Music off' }),
  },
  {
    re: new RegExp(
      String.raw`^(?:use\s+|make\s+(?:the\s+)?music\s+|set\s+(?:the\s+)?music\s+to\s+|change\s+(?:the\s+)?music\s+to\s+)?(${MOODS.join('|')})\s*(?:music)?$`,
    ),
    run: (c, m) => {
      const mood = (m[1] ?? 'calm').toUpperCase() as ScriptContent['music']['mood'];
      return {
        content: { ...c, music: { ...c.music, mood } },
        done: `${upperFirst(m[1] ?? '')} music`,
      };
    },
  },
  {
    re: /^(?:music|set\s+(?:the\s+)?(?:music\s+)?tempo\s+to|tempo)\s+(\d{2,3})\s*bpm$/,
    run: (c, m) => {
      const bpm = Number(m[1]);
      if (bpm < 60 || bpm > 180) return { error: 'Music tempo is between 60 and 180 bpm.' };
      return { content: { ...c, music: { ...c.music, bpm } }, done: `Music at ${String(bpm)} bpm` };
    },
  },
  {
    re: /^(?:use\s+|all\s+)?(cuts?|fades?|slides?|zooms?)(?:\s+transitions?)?(?:\s+between(?:\s+all)?\s+scenes)?(?:\s+everywhere)?$/,
    run: (c, m) => {
      const t = TRANSITION_WORDS[m[1] ?? ''] ?? 'CUT';
      return {
        content: {
          ...c,
          scenes: c.scenes.map((s, i) => (i === 0 ? s : { ...s, transition: t })),
        },
        done: `${upperFirst(t.toLowerCase())} between every scene`,
      };
    },
  },
  {
    re: new RegExp(String.raw`^(cut|fade|slide|zoom)\s+(?:in)?to\s+${SCENE_REF}$`),
    run: (c, m) =>
      withScene(c, m, 2, (i) => {
        const t = TRANSITION_WORDS[m[1] ?? ''] ?? 'CUT';
        return {
          content: mapScene(c, i, { transition: t }),
          done: `${upperFirst(t.toLowerCase())} into ${s1(i)}`,
        };
      }),
  },
  {
    re: new RegExp(
      String.raw`^(?:use\s+|add\s+|give\s+)?(?:an?\s+)?(${SHADE_WORDS.join('|')})\s+(?:look|shade|colou?r|tone|filter)(?:\s+(?:on|to|for)\s+${SCENE_REF})?$`,
    ),
    run: (c, m) => {
      const shade = (m[1] ?? 'warm').toUpperCase() as NonNullable<Scene['shade']>;
      if (!m[2] && !m[3] && !m[4])
        return {
          content: { ...c, scenes: c.scenes.map((s) => ({ ...s, shade })) },
          done: `${upperFirst(m[1] ?? '')} look on every scene`,
        };
      return withScene(c, m, 2, (i) => ({
        content: mapScene(c, i, { shade }),
        done: `${upperFirst(m[1] ?? '')} look on ${s1(i)}`,
      }));
    },
  },
  {
    re: /^(?:no|remove(?:\s+the)?|clear(?:\s+the)?)\s+(?:shades?|looks?|filters?|colou?r\s+(?:looks?|filters?))$/,
    run: (c) => ({
      content: { ...c, scenes: c.scenes.map((s) => ({ ...s, shade: null })) },
      done: 'Removed every colour look',
    }),
  },
  {
    re: new RegExp(
      String.raw`^(?:add|play|use)\s+(?:an?\s+)?(${SFX_WORDS.join('|')})(?:\s+sound)?(?:\s+effect)?\s+(?:to|on|at|in)\s+${SCENE_REF}$`,
    ),
    run: (c, m) =>
      withScene(c, m, 2, (i) => {
        const sfx = (m[1] ?? 'pop').toUpperCase() as NonNullable<Scene['sfx']>;
        return { content: mapScene(c, i, { sfx }), done: `${upperFirst(m[1] ?? '')} on ${s1(i)}` };
      }),
  },
  {
    re: /^(?:no|remove(?:\s+the)?|remove\s+all)\s+sound\s+effects?$|^no\s+sfx$/,
    run: (c) => ({
      content: { ...c, scenes: c.scenes.map((s) => ({ ...s, sfx: null })) },
      done: 'Removed every sound effect',
    }),
  },
];

/** Rules that keep the user's own words (case and punctuation): read from the raw clause. */
const TEXT_RULES: Rule[] = [
  {
    re: new RegExp(
      String.raw`^(?:set\s+|change\s+)?${SCENE_REF}\s+(?:on-?screen\s+)?text\s*(?::|to|=)\s*(.+)$`,
      'i',
    ),
    run: (c, m) =>
      withScene(c, m, 1, (i) => {
        const text = (m[4] ?? '').trim().replace(/^["“']|["”']$/g, '');
        if (text.length > 200) return { error: 'On-screen text is at most 200 characters.' };
        return { content: mapScene(c, i, { onScreenText: text }), done: `New text on ${s1(i)}` };
      }),
  },
  {
    re: /^(?:set\s+|change\s+)?(?:the\s+)?title\s*(?::|to|=)\s*(.+)$/i,
    run: (c, m) => {
      const title = (m[1] ?? '').trim().replace(/^["“']|["”']$/g, '');
      if (!title || title.length > 150) return { error: 'A title is 1 to 150 characters.' };
      return { content: { ...c, title }, done: 'New title' };
    },
  },
];

/** Splits "a, b and c" into clauses, keeping text after "text:" or "title:" whole. */
export function splitInstructions(input: string): string[] {
  const out: string[] = [];
  for (const line of input.split(/\n|;/)) {
    const textAt = line.search(/\b(?:text|title)\s*(?::|=)/i);
    const head = textAt >= 0 ? line.slice(0, textAt) : line;
    const tail = textAt >= 0 ? line.slice(textAt) : '';
    const parts = head
      .split(
        /,|\s+and\s+then\s+|\s+then\s+|\s+and\s+(?=(?:delete|remove|drop|duplicate|copy|add|insert|move|swap|make|set|change|use|no|turn|play|give|fade|cut|slide|zoom|scene)\b)/i,
      )
      .map((s) => s.trim());
    if (tail) {
      // "scene 2 text: …" — the clause before "text" belongs to the text instruction.
      const lead = parts.pop() ?? '';
      parts.push(`${lead} ${tail}`.trim());
    }
    out.push(...parts.filter(Boolean));
  }
  return out;
}

const tidy = (clause: string) =>
  clause
    .toLowerCase()
    .replace(/[.!?]+$/, '')
    .replace(/^(?:please\s+|can\s+you\s+|could\s+you\s+|now\s+|also\s+)+/, '')
    .replace(/\bplease$/, '')
    .replace(/\bseconds?\b/g, 'seconds')
    .replace(/\s+/g, ' ')
    .trim();

/** Applies every instruction in order, or explains the first one it cannot follow. */
export function runCopilot(c: ScriptContent, input: string): CopilotResult {
  const clauses = splitInstructions(input);
  if (!clauses.length) return { ok: false, error: 'Write what to change, e.g. “delete scene 3”.' };
  let content = c;
  const done: string[] = [];
  for (const raw of clauses) {
    const clean = tidy(raw);
    const rawClean = raw.trim().replace(/^(?:please\s+)/i, '');
    let step: Step | null = null;
    for (const rule of TEXT_RULES) {
      const m = rawClean.match(rule.re);
      if (m) {
        step = rule.run(content, m);
        break;
      }
    }
    if (!step)
      for (const rule of RULES) {
        const m = clean.match(rule.re);
        if (m) {
          step = rule.run(content, m);
          break;
        }
      }
    if (!step)
      return {
        ok: false,
        error: `I didn’t understand “${raw.trim()}”. Try, for example: ${COPILOT_EXAMPLES.slice(0, 4).join('; ')}.`,
      };
    if ('error' in step) return { ok: false, error: step.error };
    content = step.content;
    done.push(step.done);
  }
  return { ok: true, content, done };
}
