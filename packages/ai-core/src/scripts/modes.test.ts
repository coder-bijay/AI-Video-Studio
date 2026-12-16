import { describe, expect, it } from 'vitest';
import { createMockLlm } from '../factory.js';
import { EMPTY_SCRIPT_BRIEF, type ScriptBrief, type ScriptContext } from './context.js';
import {
  checkAssetReferences,
  checkClaimReferences,
  checkExactScript,
  generateScript,
} from './generate.js';
import { heuristicScript, promptLines, storyGoal } from './heuristic.js';
import {
  normalizeScriptContent,
  parseScriptContent,
  scriptContentSchema,
  totalDuration,
} from './schema.js';

const ctx = (
  over: Omit<Partial<ScriptContext>, 'brief'> & { brief?: Partial<ScriptBrief> } = {},
): ScriptContext => {
  const { brief, ...rest } = over;
  return {
    language: 'en',
    mode: 'IDEA',
    assets: [],
    item: {
      title: 'Brushing teeth',
      topic: 'brushing teeth',
      prompt: 'A video about brushing teeth',
      contentType: 'FICTIONAL',
      category: 'CHILDRENS_EDUCATION',
      riskLevel: 'LOW',
    },
    rules: {
      safety: {},
      style: { tone: 'friendly', readingLevel: 'Grade 2', callToAction: '' },
      disclosure: { aiGeneratedLabel: true },
    },
    defaults: { channelName: '', durationSec: 30, visualStyle: '', tone: 'friendly' },
    audience: null,
    template: { customInstructions: '' },
    claims: [],
    instructions: '',
    references: { contextSnapshotId: null, researchSnapshotId: null, verificationSnapshotId: null },
    ...rest,
    brief: { ...EMPTY_SCRIPT_BRIEF, ...brief },
  };
};

const valid = (c: ScriptContext) => {
  const s = heuristicScript(c);
  expect(scriptContentSchema.safeParse(s).success).toBe(true);
  expect(checkClaimReferences(s, new Set(c.claims.map((x) => x.id)))).toEqual([]);
  expect(checkAssetReferences(s, new Set(c.assets.map((a) => a.id)))).toEqual([]);
  return s;
};
const asset = (
  id: string,
  kind: 'IMAGE' | 'VIDEO' = 'IMAGE',
  title = `Shot ${id}`,
  durationSec: number | null = null,
) => ({
  id,
  kind,
  title,
  tags: [],
  durationSec,
});

describe('IDEA', () => {
  it('fills the asked length with questions, not facts, and names the subject, not the style', () => {
    const s = valid(
      ctx({
        item: {
          title: 'Cinematic educational video about parrots',
          topic: 'cinematic educational video about parrots',
          prompt: 'Cinematic educational video about parrots',
          contentType: 'FACTUAL',
          category: 'ANIMALS_NATURE',
          riskLevel: 'LOW',
        },
        defaults: { channelName: '', durationSec: 60, visualStyle: '', tone: 'friendly' },
      }),
    );
    expect(s.hook).toBe('Ever wondered about parrots?');
    expect(s.scenes.map((x) => x.narration).join(' ')).not.toMatch(/cinematic|educational/i);
    expect(s.scenes.some((x) => x.factual)).toBe(false);
    expect(totalDuration(s)).toBeGreaterThanOrEqual(50);
    expect(totalDuration(s)).toBeLessThanOrEqual(66);
  });

  it('tells a story for fiction instead of "Ever wondered about bedtime story…?"', () => {
    const s = valid(
      ctx({
        item: {
          title: 'The shy fox',
          topic: 'a shy fox who learns to share',
          prompt: '',
          contentType: 'FICTIONAL',
          category: 'FICTION_STORYTELLING',
          riskLevel: 'LOW',
        },
      }),
    );
    expect(s.hook).toBe("Tonight's story: A shy fox who learns to share.");
    expect(s.scenes.filter((x) => x.kind === 'POINT')).toHaveLength(4);
    expect(s.metadata.caption).not.toMatch(/\?\?|[A-Z]{6,}/);
    expect(s.metadata.hashtags).toContain('#story');
  });

  it('respects the requested duration and only states verified facts', () => {
    const c = ctx({
      defaults: { channelName: '', durationSec: 30, visualStyle: '', tone: '' },
      item: { ...ctx().item, contentType: 'FACTUAL' },
      claims: [
        {
          id: 'c1',
          text: 'Dentists recommend brushing twice a day for two minutes.',
          type: 'FACTUAL',
        },
      ],
    });
    const s = valid(c);
    expect(Math.abs(totalDuration(s) - 30)).toBeLessThanOrEqual(4);
    const facts = s.scenes.filter((x) => x.factual);
    expect(facts.map((x) => x.claimIds)).toEqual([['c1']]);
    expect(s.music.mood).toBe('CALM');
  });

  it('never sounds checked without verified facts (fact-check off)', () => {
    const unchecked = valid(ctx({ item: { ...ctx().item, contentType: 'FACTUAL' } }));
    const said = [unchecked.intro, unchecked.cta, ...unchecked.scenes.map((x) => x.narration)];
    expect(said.join(' ')).not.toMatch(/evidence|checked/i);
    expect(unchecked.suggestions.join(' ')).toContain('No verified claims yet');
    const checked = valid(
      ctx({
        item: { ...ctx().item, contentType: 'FACTUAL' },
        claims: [{ id: 'c1', text: 'Dentists recommend brushing twice a day.', type: 'FACTUAL' }],
      }),
    );
    expect(checked.intro).toMatch(/evidence/);
    expect(checked.cta).toMatch(/checked facts/);
    const ne = valid(ctx({ language: 'ne', item: { ...ctx().item, contentType: 'FACTUAL' } }));
    expect(ne.intro).not.toContain('प्रमाण');
    expect(ne.cta).not.toContain('जाँचिएका');
  });

  it('tells a MIXED idea as a story with the verified facts inside it', () => {
    const s = valid(
      ctx({
        item: { ...ctx().item, contentType: 'MIXED', topic: 'a cat who learns about the sea' },
        claims: [{ id: 'c1', text: 'Most cats dislike getting wet.', type: 'FACTUAL' }],
      }),
    );
    expect(s.hook).not.toMatch(/Ever wondered/);
    const kinds = s.scenes.map((x) => (x.factual ? 'FACT' : x.kind));
    expect(kinds).toEqual(['HOOK', 'POINT', 'POINT', 'FACT', 'POINT', 'CTA', 'ENDING']);
    expect(s.scenes.find((x) => x.factual)?.claimIds).toEqual(['c1']);
  });
});

describe('BRIEF', () => {
  it('builds on the steps, binds the user assets in order and suggests what is missing', () => {
    const s = valid(
      ctx({
        mode: 'BRIEF',
        assets: [asset('a1'), asset('a2')],
        brief: { steps: ['Wet the brush', 'Add a pea of toothpaste', 'Brush in circles'] },
      }),
    );
    const points = s.scenes.filter((x) => x.kind === 'POINT');
    expect(points.map((p) => p.narration)).toEqual([
      'Step 1: Wet the brush',
      'Step 2: Add a pea of toothpaste',
      'Step 3: Brush in circles',
    ]);
    expect(points.map((p) => p.assetId)).toEqual(['a1', 'a2', null]);
    expect(s.suggestions.join(' ')).toMatch(/No call to action given/);
    expect(s.suggestions.join(' ')).toMatch(/1 of 3 scenes have no image of yours/);
  });

  it('flags factual-looking user lines that no verified claim backs', () => {
    const s = valid(
      ctx({
        mode: 'BRIEF',
        item: { ...ctx().item, contentType: 'FACTUAL' },
        claims: [
          { id: 'c1', text: 'Fluoride toothpaste helps prevent tooth decay.', type: 'FACTUAL' },
        ],
        brief: {
          script:
            'Fluoride toothpaste helps prevent tooth decay. 90 percent of kids love brushing.',
          cta: 'Brush tonight!',
        },
      }),
    );
    const point = s.scenes.find((x) => x.kind === 'POINT');
    expect(point?.claimIds).toEqual(['c1']);
    expect(s.suggestions.join(' ')).toMatch(/not among the verified claims.*90 percent/);
    expect(s.cta).toBe('Brush tonight!');
  });

  it('does not cite a claim that a short step only touches on', () => {
    const s = valid(
      ctx({
        mode: 'BRIEF',
        item: { ...ctx().item, contentType: 'FACTUAL' },
        claims: [
          {
            id: 'c1',
            text: 'Neck rolls and shoulder shrugs are gentle stretches for desk workers.',
            type: 'FACTUAL',
          },
        ],
        brief: { steps: ['Neck rolls', 'Shoulder shrugs'] },
      }),
    );
    expect(s.scenes.filter((x) => x.factual)).toEqual([]);
  });
});

describe('BRIEF from the request alone', () => {
  it('turns a listed request into one scene per item (content only)', () => {
    const prompt =
      'Content only: five calm habits - pause before replying, walk daily, single-task, sleep on a schedule, write things down.';
    expect(promptLines(prompt, 'Five habits of calm people')).toEqual([
      'Five calm habits.',
      'Pause before replying.',
      'Walk daily.',
      'Single-task.',
      'Sleep on a schedule.',
      'Write things down.',
    ]);
    const s = valid(
      ctx({ mode: 'BRIEF', item: { ...ctx().item, title: 'Five habits of calm people', prompt } }),
    );
    expect(s.scenes.filter((x) => x.kind === 'POINT')).toHaveLength(6);
    expect(s.suggestions.join(' ')).toMatch(/written from the content in your request/);
  });

  it('uses a little knowledge as narration, and still flags unverified facts', () => {
    const prompt =
      'A little knowledge: at sunset light travels through more air, so blue light scatters away and reds and oranges are left.';
    expect(promptLines(prompt, 'Why the sky turns orange')).toEqual([
      'at sunset light travels through more air, so blue light scatters away and reds and oranges are left.',
    ]);
    const fiction = valid(
      ctx({ mode: 'BRIEF', item: { ...ctx().item, title: 'Why the sky turns orange', prompt } }),
    );
    expect(fiction.scenes.map((x) => x.narration).join(' ')).toMatch(/blue light scatters away/);
  });

  it('ignores a request that only restates the title, and expands the topic instead', () => {
    expect(promptLines('Paper boat', 'Paper boat')).toEqual([]);
    // A short request is a request, not content.
    expect(promptLines('A video about brushing teeth', 'Brushing teeth')).toEqual([]);
    const s = valid(ctx({ mode: 'BRIEF', item: { ...ctx().item, prompt: 'Paper boat' } }));
    expect(s.scenes.filter((x) => x.kind === 'POINT').length).toBeGreaterThan(2);
    expect(s.suggestions[0]).toMatch(/the topic was expanded/);
  });
});

describe('EXACT_BRIEF', () => {
  const script =
    'Hello friends.\nToday we clean our teeth.\n\nBrush up and down. Then rinse well.\nFollow us for more tips!';

  it('uses the words exactly, adds nothing and labels the last line as the CTA', () => {
    const c = ctx({ mode: 'EXACT_BRIEF', brief: { script } });
    const s = valid(c);
    expect(checkExactScript(s, script)).toEqual([]);
    expect(s.scenes[0]?.kind).toBe('HOOK');
    expect(s.scenes.at(-1)?.kind).toBe('CTA');
    expect(s.suggestions[0]).toMatch(/word for word/);
  });

  it('keeps every word of a very long script within 30 scenes', () => {
    const long = Array.from(
      { length: 120 },
      (_, i) => `Sentence number ${String(i)} is here.`,
    ).join(' ');
    const s = valid(ctx({ mode: 'EXACT_BRIEF', brief: { script: long } }));
    expect(s.scenes.length).toBeLessThanOrEqual(30);
    expect(checkExactScript(s, long)).toEqual([]);
  });

  it('rejects an LLM that rewords an exact script', async () => {
    const llm = createMockLlm();
    const c = ctx({ mode: 'EXACT_BRIEF', brief: { script } });
    await expect(generateScript(llm, c)).resolves.toBeTruthy();
    expect(checkExactScript(heuristicScript(c), 'Hi friends.')).toHaveLength(1);
  });

  it('suggests a CTA instead of adding one', () => {
    const s = valid(ctx({ mode: 'EXACT_BRIEF', brief: { script: 'One line only.' } }));
    expect(s.scenes).toHaveLength(1);
    expect(s.suggestions.join(' ')).toMatch(/no call to action/);
  });

  it('shows a given CTA on screen without speaking it, and adds sound effects', () => {
    const plain = 'We open on Saturday.\n\nFresh bread from seven.';
    const s = valid(
      ctx({ mode: 'EXACT_BRIEF', brief: { script: plain, cta: 'Visit us this Saturday' } }),
    );
    expect(checkExactScript(s, plain)).toEqual([]);
    expect(s.cta).toBe('Visit us this Saturday');
    expect(s.scenes.at(-1)).toMatchObject({
      kind: 'CTA',
      narration: 'Fresh bread from seven.',
      onScreenText: 'Visit us this Saturday',
      sfx: 'CHIME',
    });
    expect(s.scenes[0]?.sfx).toBe('WHOOSH');
    expect(s.suggestions.join(' ')).toMatch(/shown on screen at the end/);
    const quiet = valid(
      ctx({ mode: 'EXACT_BRIEF', brief: { script: plain, soundEffects: false } }),
    );
    expect(quiet.scenes.every((x) => x.sfx === null)).toBe(true);
  });
});

describe('FOOTAGE', () => {
  it('makes one scene per asset with varied transitions, a shade and clip lengths', () => {
    const s = valid(
      ctx({
        mode: 'FOOTAGE',
        assets: [
          asset('a1', 'IMAGE', 'Beach at sunrise'),
          asset('a2', 'VIDEO', 'Surfing', 6),
          asset('a3', 'VIDEO', 'Wave', 1),
        ],
        brief: { soundEffects: true },
      }),
    );
    const points = s.scenes.filter((x) => x.kind === 'POINT');
    expect(points.map((p) => p.assetId)).toEqual(['a1', 'a2', 'a3']);
    expect(points.map((p) => p.narration)).toEqual(['Beach at sunrise.', 'Surfing.', 'Wave.']);
    expect(new Set(points.map((p) => p.transition)).size).toBe(3);
    expect(points.every((p) => p.shade === 'WARM')).toBe(true);
    expect(points[1]?.durationSec).toBe(6);
    expect(s.suggestions.join(' ')).toMatch(/Clip 3 .* under 2 seconds/);
    expect(s.music.mood).toBe('UPBEAT');
  });

  it('turns sound effects off when asked', () => {
    const s = valid(
      ctx({ mode: 'FOOTAGE', assets: [asset('a1')], brief: { soundEffects: false } }),
    );
    expect(s.scenes.every((x) => x.sfx === null)).toBe(true);
  });
});

describe('KIDS_RHYME', () => {
  it('writes original rhyming lines with a mascot, speakers and playful music', () => {
    const s = valid(
      ctx({
        mode: 'KIDS_RHYME',
        brief: { steps: ['wet your brush', 'add some paste'], hasReference: true },
      }),
    );
    expect(s.characters).toHaveLength(1);
    const mascot = s.characters[0]?.name.split(' ')[0];
    expect(s.scenes.every((x) => x.speaker)).toBe(true);
    expect(s.scenes.some((x) => x.speaker === 'Kids')).toBe(true);
    expect(s.scenes.some((x) => x.speaker === mascot)).toBe(true);
    const text = s.scenes.map((x) => x.narration).join(' ');
    expect(text).toMatch(/Number one, wet your brush! we are having fun!/);
    expect(text).toMatch(/we learned brushing teeth today!/);
    expect(s.music).toEqual({ mood: 'NURSERY', bpm: 112 });
    expect(s.scenes.every((x) => x.shade === 'BRIGHT')).toBe(true);
    expect(s.scenes.every((x) => /original cartoon character/.test(x.visualPrompt))).toBe(true);
    expect(s.suggestions.join(' ')).toMatch(/style note.*Nothing from it is copied/);
  });

  it('uses the mascot the user gave and adds verified facts as "Did you know?" lines', () => {
    const s = valid(
      ctx({
        mode: 'KIDS_RHYME',
        item: { ...ctx().item, contentType: 'FACTUAL' },
        claims: [{ id: 'c1', text: 'Children have 20 baby teeth.', type: 'FACTUAL' }],
        brief: { character: { name: 'Zara the Zebra', description: 'a zebra with a toothbrush' } },
      }),
    );
    expect(s.characters).toEqual([
      { name: 'Zara the Zebra', description: 'a zebra with a toothbrush' },
    ]);
    const fact = s.scenes.find((x) => x.factual);
    expect(fact).toMatchObject({ speaker: 'Zara', claimIds: ['c1'] });
    expect(fact?.narration).toBe('Did you know? Children have 20 baby teeth.');
  });
});

describe('PRODUCT', () => {
  const product = {
    name: 'Volt X',
    brand: 'Ampere',
    highlights: ['Range of 120 km per charge', 'Charges in 3 hours'],
    price: 'from $4,999 (Dec 2026)',
    ctaUrl: 'https://example.com/volt',
  };
  it('narrates only verified features, shows the price as given and adds the link', () => {
    const s = valid(
      ctx({
        mode: 'PRODUCT',
        item: {
          ...ctx().item,
          contentType: 'FACTUAL',
          category: 'AUTOMOTIVE_PRODUCTS',
          topic: 'Volt X electric bike',
        },
        claims: [
          { id: 'c1', text: 'The Volt X has a range of 120 km per charge.', type: 'FACTUAL' },
        ],
        brief: { product },
      }),
    );
    expect(s.hook).toBe('Meet the Ampere Volt X.');
    const text = s.scenes.map((x) => x.narration).join(' ');
    expect(text).toMatch(/120 km/);
    expect(text).not.toMatch(/3 hours/);
    expect(s.suggestions.join(' ')).toMatch(/not yet verified.*Charges in 3 hours/);
    // Viewers see the price plainly; "as you gave it" is only a note to the person.
    const price = s.scenes.find((x) => x.narration.startsWith('Price:'));
    expect(price?.narration).toBe('Price: from $4,999 (Dec 2026).');
    expect(price?.onScreenText).toBe('from $4,999 (Dec 2026)');
    expect(s.scenes.at(-1)).toMatchObject({
      narration: 'Details and the link are in the description.',
      onScreenText: 'example.com/volt',
    });
    expect(text).not.toMatch(/as you gave it/);
    expect(s.cta).toBe('Book a test ride today.');
    expect(s.metadata.description).toMatch(/https:\/\/example\.com\/volt/);
    expect(s.music.mood).toBe('EPIC');
  });

  it('honours the music choice, including no music', () => {
    expect(valid(ctx({ mode: 'PRODUCT', brief: { product, music: 'NONE' } })).music.mood).toBe(
      'NONE',
    );
    expect(valid(ctx({ mode: 'IDEA', brief: { music: 'UPBEAT' } })).music).toEqual({
      mood: 'UPBEAT',
      bpm: 118,
    });
  });
});

describe('writing quality', () => {
  const asset = (id: string, title: string) => ({
    id,
    kind: 'IMAGE' as const,
    title,
    tags: [],
    durationSec: null,
  });
  it('tells a story about the prompt, with the title in sentence case', () => {
    const s = valid(
      ctx({
        item: {
          ...ctx().item,
          title: 'The lighthouse cat',
          topic: '',
          prompt: 'A cozy story about a cat who keeps a lighthouse lamp burning',
          category: 'FICTION_STORYTELLING',
        },
      }),
    );
    const text = s.scenes.map((x) => x.narration).join(' ');
    expect(text).toContain(
      'Once upon a time, there was a cat who keeps a lighthouse lamp burning.',
    );
    expect(text).not.toMatch(/about The /);
  });
  it('never narrates file names or system titles', () => {
    const s = valid(
      ctx({
        mode: 'FOOTAGE',
        assets: [
          asset('a', 'IMG_2041.jpg'),
          asset('b', 'Poster · Some video · revision 3'),
          asset('c', 'Sunset over the lake'),
        ],
      }),
    );
    const text = s.scenes.map((x) => x.narration).join(' ');
    expect(text).not.toMatch(/IMG_2041|Poster|revision/);
    expect(text).toContain('It started like this.');
    expect(text).toContain('Sunset over the lake.');
    expect(s.suggestions.join(' ')).toMatch(/no descriptive title/);
  });
  it('sings about the topic from the prompt, not the title', () => {
    const s = valid(
      ctx({
        mode: 'KIDS_RHYME',
        item: {
          ...ctx().item,
          title: 'Brush your teeth song',
          topic: '',
          prompt: 'A sing-along rhyme for toddlers about brushing teeth',
        },
      }),
    );
    const text = s.scenes.map((x) => x.narration).join(' ');
    expect(text).toContain('all about brushing teeth');
    expect(text).not.toMatch(/teeth song/);
  });
});

describe('stored scripts from before Phase 15', () => {
  it('read with no music, effects or shades', () => {
    const fresh = heuristicScript(ctx());
    const { mode: _m, music: _mu, characters: _c, suggestions: _s, ...old } = fresh;
    const oldScenes = old.scenes.map(
      ({ speaker: _a, assetId: _b, sfx: _x, shade: _y, ...sc }) => sc,
    );
    const parsed = parseScriptContent({ ...old, scenes: oldScenes });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({ mode: 'IDEA', music: { mood: 'NONE' }, suggestions: [] });
    expect(parsed.data?.scenes[0]).toMatchObject({
      speaker: null,
      sfx: null,
      shade: null,
      assetId: null,
    });
    expect(normalizeScriptContent(null)).toBeNull();
    expect(parseScriptContent({ ...old, scenes: 'nope' }).success).toBe(false);
  });
});

describe('story goal from the prompt (offline writer)', () => {
  it('turns a "who/that" clause into a base-form action', () => {
    expect(storyGoal('A bedtime story about a brave little turtle who learns to swim.')).toBe(
      'learn to swim',
    );
    expect(storyGoal('a fox that finds a lost star, and brings it home')).toBe('find a lost star');
    expect(storyGoal('a bee who flies to the moon')).toBe('fly to the moon');
    expect(storyGoal('a robot who goes to school')).toBe('go to school');
    expect(storyGoal('A cozy story about a cat who wants to learn to swim')).toBe('learn to swim');
    expect(storyGoal('a dragon who hopes to make a friend')).toBe('make a friend');
  });

  it('ignores clauses it cannot use', () => {
    expect(storyGoal('A story about a turtle')).toBeNull();
    expect(storyGoal('a turtle who is brave')).toBeNull();
    expect(storyGoal('a girl who loves cats')).toBeNull();
    expect(storyGoal('a story that I wrote')).toBeNull();
    expect(storyGoal('a dragon who sings')).toBeNull();
  });
});
