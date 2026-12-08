import type { StructuredScript } from '@avs/shared-types';
import { briefDurationSec, parsePastedScript, pastedSceneSeconds, type PastedScript } from './pasted-script';

/**
 * What kind of request the owner gave, and how the video should be made from it:
 *   - idea:   a title or a few words → the AI plans the whole video (related points, facts,
 *             picture ideas, on-screen text, hashtags).
 *   - brief:  a plan (steps, how pictures should look, some lines) → everything given is kept
 *             exactly; the AI only fills what is missing.
 *   - script: every scene's words are written → used word for word, no AI rewrite.
 */
export type RequestKind = 'idea' | 'brief' | 'script';

export interface Brief {
  kind: RequestKind;
  script: PastedScript;
  /** Scene numbers the owner left without words / without a picture description. */
  gaps: { narration: number[]; visual: number[] };
}

const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

export function readBrief(prompt: string): Brief {
  const script = parsePastedScript(prompt);
  const scenes = script.scenes;
  const gaps = { narration: scenes.filter((s) => !s.narration).map((s) => s.order), visual: scenes.filter((s) => !s.visualGiven).map((s) => s.order) };
  const spoken = scenes.filter((s) => s.narration).length;
  let kind: RequestKind;
  if (!scenes.length || (!spoken && scenes.length < 2)) kind = 'idea';
  else if (!script.structured) kind = words(prompt) < 120 ? 'idea' : 'script';
  else kind = gaps.narration.length ? 'brief' : 'script';
  // A short idea can say its length too ("How volcanoes erupt, in 60 seconds").
  if (kind === 'idea' && script.settings.durationSec === undefined && prompt.length < 400) script.settings.durationSec = briefDurationSec(prompt);
  return { kind, script, gaps };
}

/** The owner's settings and instructions as writing rules (any request kind). */
export function briefRules(b: Brief): string[] {
  const s = b.script.settings;
  const out: string[] = [];
  if (s.topic) out.push(`The video is about: ${s.topic}.`);
  if (s.audience) out.push(`Audience, as the owner wrote it: ${s.audience}. Pitch every word and picture at them.`);
  if (s.tone) out.push(`Tone, as the owner wrote it: ${s.tone}.`);
  if (s.style) out.push(`Picture style, as the owner wrote it: ${s.style}. Describe every visualPrompt in this style.`);
  if (s.music) out.push(`The owner wants this music feel (do not mention it in narration): ${s.music}.`);
  for (const n of s.notes) out.push(`Owner's instruction: ${n}`);
  return out;
}

/** A short idea: plan the whole video around it. */
export const IDEA_RULES = [
  'The request is a short idea or title. Plan the complete video around it: pick 3-6 related points a viewer of this audience would want (what it is, why it matters, surprising details, an everyday example), in a clear order with a hook up front and a payoff at the end.',
  "Every scene's visualPrompt describes one concrete picture to find or make: the subject, what it is doing, the setting and the framing (for example: close-up of a honeybee collecting pollen on a sunflower). No text, logos or real people unless the topic is about them.",
  'Give each scene short onScreenText (2-6 words) that sums it up.',
];

/** A detailed plan the owner wants the AI to write from (not word for word). */
export const PLAN_RULES = [
  'The request is a detailed plan from the owner. Follow it exactly: the same steps and scenes in the same order, the pictures as they describe them (copy their descriptions into visualPrompt), and every line they wrote for narration or on-screen text word for word. Only write what the plan leaves out.',
];

/** The storyboard the AI must complete (owner's parts copied, gaps written). */
export function storyboardRules(b: Brief): string[] {
  const board = b.script.scenes.map((s) => ({
    order: s.order,
    narration: s.narration,
    ...(s.brief ? { whatThisSceneDoes: s.brief } : {}),
    visual: s.visualGiven ? s.visualPrompt : '',
    onScreenText: s.onScreenText ?? '',
  }));
  return [
    ...PLAN_RULES,
    `Complete this storyboard. Return exactly ${board.length} scenes in this order. For each scene: when "narration" is given, copy it word for word; when it is empty, write narration that does what "whatThisSceneDoes" asks (if given), fits the picture and flows from the scene before. When "visual" is given, copy it into visualPrompt; when empty, describe a concrete picture for the narration. Keep any given onScreenText. Storyboard: ${JSON.stringify(board)}`,
  ];
}

/**
 * The owner's plan with the AI's draft filling only its gaps. Whatever the AI returned for a part
 * the owner wrote is ignored, so their words, order and picture descriptions always win.
 */
export function mergeBrief(own: PastedScript, ai: StructuredScript): StructuredScript {
  const scenes = own.scenes.map((s, i) => {
    const a = ai.scenes[i];
    const narration = s.narration || a?.narration?.trim() || '';
    return {
      order: i + 1,
      durationSec: narration ? pastedSceneSeconds(narration) : 3,
      narration,
      ...((s.onScreenText || a?.onScreenText) ? { onScreenText: s.onScreenText || a?.onScreenText } : {}),
      visualPrompt: s.visualGiven ? s.visualPrompt : a?.visualPrompt || s.visualPrompt,
      ...(a?.motionPrompt ? { motionPrompt: a.motionPrompt } : {}),
      ...(a?.transition ? { transition: a.transition } : {}),
      mode: a?.mode ?? 'TEMPLATE_MOTION',
      claimIds: a?.claimIds ?? [],
    };
  });
  return {
    title: own.given.title ? own.title : ai.title || own.title,
    greeting: '',
    hook: own.given.hook ? own.hook : ai.hook || scenes[0]?.narration || '',
    intro: '',
    keyPoints: ai.keyPoints ?? [],
    scenes,
    cta: own.given.cta ? own.cta : ai.cta,
    ending: own.ending,
    metadata: {
      description: own.given.description ? own.metadata.description : ai.metadata.description || own.metadata.description,
      caption: own.given.description ? own.metadata.caption : ai.metadata.caption || own.metadata.caption,
      hashtags: own.given.hashtags ? own.metadata.hashtags : ai.metadata.hashtags,
      thumbnailText: own.given.thumbnail ? own.metadata.thumbnailText : ai.metadata.thumbnailText || own.metadata.thumbnailText,
    },
  };
}
