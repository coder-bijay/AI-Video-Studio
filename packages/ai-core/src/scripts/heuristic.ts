import type { ScriptClaim, ScriptContext } from './context.js';
import type { Scene, ScriptContent, ScriptMusicMood, Shade, SoundEffect } from './schema.js';

/**
 * Keyless, deterministic script writer for local development and tests (Phase 7, extended for the
 * Phase 15 video modes). Real-world facts only ever come from verified claims; everything else it
 * writes is framing (hooks, questions, story, rhymes, calls to action) or the user's own words.
 */

/** Fixed phrases. Facts are never written here: they come from claims. */
const PHRASES = {
  en: {
    hook: (t: string) => `Ever wondered about ${t}?`,
    intro: (t: string) => `Here is what the evidence says about ${t}.`,
    cta: 'Follow for more short, checked facts.',
    storyCta: 'Follow for more stories.',
    ending: 'Thanks for watching.',
    story: 'And so the story goes on.',
    storyHook: (t: string) => `Tonight's story: ${t}.`,
    storyBeats: (t: string) => [
      `Once upon a time, there was a tale about ${t}.`,
      'Every day brought something new, and a little problem began to grow.',
      'Then came a moment of courage, kindness and a brand new idea.',
      'In the end, everyone learned something worth keeping.',
    ],
    stepsHook: (t: string) => `${capital(t)}, step by step.`,
    step: (n: number, s: string) => `Step ${String(n)}: ${s}`,
    footageHook: (t: string, n: number) => `${capital(t)} in ${String(n)} moments.`,
    footageLine: (title: string) => `${capital(title)}.`,
    footageCta: 'Follow for more.',
    productHook: (name: string) => `Meet the ${name}.`,
    productIntro: (name: string, n: number) =>
      n ? `${String(n)} things to know about the ${name}.` : `Here is the ${name}.`,
    productCta: 'Find out more at the link.',
    vehicleCta: 'Book a test ride today.',
    price: (p: string) => `Price as you gave it: ${p}`,
  },
  ne: {
    hook: (t: string) => `के तपाईंले कहिल्यै ${t} बारे सोच्नुभएको छ?`,
    intro: (t: string) => `${t} बारे प्रमाणले के भन्छ, हेरौँ।`,
    cta: 'थप जाँचिएका तथ्यहरूका लागि फलो गर्नुहोस्।',
    storyCta: 'थप कथाहरूका लागि फलो गर्नुहोस्।',
    ending: 'हेर्नुभएकोमा धन्यवाद।',
    story: 'र कथा यसरी अगाडि बढ्छ।',
    storyHook: (t: string) => `आजको कथा: ${t}।`,
    storyBeats: (t: string) => [
      `एक समयको कुरा हो, ${t} बारे एउटा कथा थियो।`,
      'हरेक दिन केही नयाँ हुन्थ्यो, र एउटा सानो समस्या बढ्दै गयो।',
      'त्यसपछि साहस, दया र नयाँ विचारको क्षण आयो।',
      'अन्त्यमा, सबैले राख्न लायक केही सिके।',
    ],
    stepsHook: (t: string) => `${t}, चरणबद्ध रूपमा।`,
    step: (n: number, s: string) => `चरण ${String(n)}: ${s}`,
    footageHook: (t: string, n: number) => `${t}, ${String(n)} क्षणमा।`,
    footageLine: (title: string) => `${title}।`,
    footageCta: 'थपका लागि फलो गर्नुहोस्।',
    productHook: (name: string) => `${name} सँग चिनजान गर्नुहोस्।`,
    productIntro: (name: string, n: number) =>
      n ? `${name} बारे ${String(n)} कुरा।` : `यो हो ${name}।`,
    productCta: 'थप जानकारी लिङ्कमा।',
    vehicleCta: 'आजै टेस्ट राइड बुक गर्नुहोस्।',
    price: (p: string) => `तपाईंले दिएको मूल्य: ${p}`,
  },
} as const;

const capital = (s: string) => (s[0] ?? '').toUpperCase() + s.slice(1);
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
const firstWords = (s: string, n: number) => {
  const w = s.split(/\s+/).filter(Boolean);
  return w.length > n ? `${w.slice(0, n).join(' ')}…` : s;
};
/** Topic without trailing punctuation, so templates can add their own. */
const bareTopic = (t: string) => t.trim().replace(/[\s?!.।]+$/u, '');
/** Readable hashtag: letters and digits only, lower case, at most 40 characters. */
const hashtag = (s: string) =>
  `#${s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .slice(0, 40)}`;
const CATEGORY_TAGS: Record<string, string[]> = {
  AUTOMOTIVE_PRODUCTS: ['#automotive'],
  ANIMALS_NATURE: ['#animals', '#nature'],
  CHILDRENS_EDUCATION: ['#kidslearning'],
  SCIENCE_TECHNOLOGY: ['#science'],
  HISTORY_CULTURE: ['#history'],
  ENTERTAINMENT_LIFESTYLE: ['#lifestyle'],
  FICTION_STORYTELLING: ['#story'],
  OTHER: [],
};
const VEHICLE = /\b(bike|motorbike|motorcycle|scooter|car|suv|truck|ev|vehicle)\b/i;

/** Narration pace used when a scene's length follows its words (about 150 words a minute). */
export const WORDS_PER_SECOND = 2.5;

/** Spread the target duration over scenes by word count (at least 2 s each). */
export function distributeDurations(scenes: Scene[], target: number): Scene[] {
  const total = scenes.reduce((n, s) => n + Math.max(words(s.narration), 3), 0);
  return scenes.map((s) => ({
    ...s,
    durationSec: Math.max(2, Math.round((target * Math.max(words(s.narration), 3)) / total)),
  }));
}

/**
 * Each scene as long as its words take to say, plus a breath. `keepLonger` keeps a planned length
 * that is longer (a clip plays in full).
 */
const natural = (scenes: Scene[], keepLonger = false) =>
  scenes.map((s) => {
    const spoken = Math.round(words(s.narration) / WORDS_PER_SECOND + 0.8);
    return {
      ...s,
      durationSec: Math.min(120, Math.max(2, spoken, keepLonger ? s.durationSec : 0)),
    };
  });

/** Split text into sentences without changing a single character of them. */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?।])\s+|\n+/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Group sentences into scene-sized blocks without rewording. Blocks grow with the text so a long
 * script still fits the 30-scene limit and no word is ever dropped.
 */
function blocks(text: string, minWords = 25): string[] {
  const maxWords = Math.max(minWords, Math.ceil(words(text) / 26));
  const out: string[] = [];
  let cur: string[] = [];
  const flush = () => {
    if (cur.length) out.push(cur.join(' '));
    cur = [];
  };
  for (const para of text.split(/\n\s*\n/)) {
    for (const s of sentences(para)) {
      if (cur.length && words([...cur, s].join(' ')) > maxWords) flush();
      cur.push(s);
    }
    // Paragraphs end a block unless that would exceed the scene limit.
    if (out.length < 26) flush();
  }
  flush();
  return out;
}

const tokens = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 2),
  );
/** Share of a sentence's words found in a claim. */
const overlap = (a: string, b: string) => {
  const ta = tokens(a);
  if (!ta.size) return 0;
  const tb = tokens(b);
  let n = 0;
  for (const w of ta) if (tb.has(w)) n++;
  return n / ta.size;
};
/** Digits, years, units or superlatives: wording that asserts a checkable fact. */
const LOOKS_FACTUAL =
  /\d|\b(percent|million|billion|km|kg|mph|kph|hours?|years?|fastest|largest|biggest|best|first|only|most|least|proven|studies|scientists?|research)\b/i;

/** The verified claim a user's sentence restates, if any (at least 60% of its words). */
function matchClaim(sentence: string, claims: ScriptClaim[]): ScriptClaim | null {
  let best: ScriptClaim | null = null;
  let score = 0.6;
  for (const c of claims) {
    if (c.type !== 'FACTUAL') continue;
    const o = overlap(sentence, c.text);
    if (o >= score) {
      best = c;
      score = o;
    }
  }
  return best;
}

const MUSIC: Record<ScriptContext['mode'], { mood: ScriptMusicMood; bpm: number }> = {
  IDEA: { mood: 'CALM', bpm: 90 },
  BRIEF: { mood: 'CALM', bpm: 95 },
  FOOTAGE: { mood: 'UPBEAT', bpm: 118 },
  KIDS_RHYME: { mood: 'PLAYFUL', bpm: 112 },
  EXACT_BRIEF: { mood: 'CALM', bpm: 90 },
  PRODUCT: { mood: 'CORPORATE', bpm: 108 },
};

function chooseMusic(ctx: ScriptContext): { mood: ScriptMusicMood; bpm: number } {
  const m = ctx.brief.music;
  if (m === 'NONE') return { mood: 'NONE', bpm: 100 };
  if (m !== 'AUTO' && m in BPM)
    return { mood: m as ScriptMusicMood, bpm: BPM[m as ScriptMusicMood] };
  if (ctx.mode === 'PRODUCT' && ctx.item.category === 'AUTOMOTIVE_PRODUCTS')
    return { mood: 'EPIC', bpm: 120 };
  return MUSIC[ctx.mode];
}
const BPM: Record<ScriptMusicMood, number> = {
  NONE: 100,
  CALM: 90,
  UPBEAT: 118,
  PLAYFUL: 112,
  EPIC: 120,
  CORPORATE: 108,
};

/** Kids mascots: invented, generic animals with names; never an existing character. */
const MASCOTS = [
  {
    name: 'Pip the Penguin',
    description: 'a small round penguin with a yellow scarf and big friendly eyes',
  },
  {
    name: 'Tilly the Turtle',
    description: 'a cheerful green turtle with a patterned orange shell',
  },
  { name: 'Benny the Bunny', description: 'a fluffy blue bunny with floppy ears and red sneakers' },
  { name: 'Mo the Monkey', description: 'a playful brown monkey with a striped purple cap' },
  {
    name: 'Luna the Ladybug',
    description: 'a bright red ladybug with three white spots and a big smile',
  },
];
const pick = <T>(list: readonly T[], key: string): T => {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return list[h % list.length] as T;
};

/** Original rhyme lines: fixed rhyming endings, with the topic placed inside the line. */
const RHYME = {
  open: (m: string) => [
    `${m} wakes up with the morning sun,`,
    'it is time to learn and have some fun!',
  ],
  learn: (t: string) => ['Today we are learning, me and you,', `all about ${t}, yes it is true!`],
  numbers: [
    ['Number one,', 'we are having fun!'],
    ['Number two,', 'we know what to do!'],
    ['Number three,', 'just like me!'],
    ['Number four,', 'let us do some more!'],
    ['Number five,', 'we dance and jive!'],
    ['Number six,', 'clap, clap, quick, quick!'],
  ],
  chorus: (t: string) => ['La la la, and hip hooray,', `we learned ${t} today!`],
  close: (t: string) => ['Bye-bye friends, it is time to go,', `now ${t} is what we know!`],
  fact: 'Did you know?',
} as const;

type Writer = (ctx: ScriptContext, h: Helpers) => Draft;
interface Draft {
  scenes: Scene[];
  hook: string;
  intro: string;
  cta: string;
  ending: string;
  keyPoints: string[];
  suggestions: string[];
  characters: { name: string; description: string }[];
  /** Fit to the target duration (true) or let each scene take as long as its words (false). */
  fit: boolean;
  /** With fit=false, keep a scene's planned length when it is longer than its words need. */
  keepLonger?: boolean;
}

interface Helpers {
  p: (typeof PHRASES)['en'] | (typeof PHRASES)['ne'];
  topic: string;
  scene: (kind: Scene['kind'], narration: string, extra?: Partial<Scene>) => Scene;
  claimScenes: (fx?: Partial<Scene>) => Scene[];
  fx: (s: SoundEffect) => SoundEffect | null;
}

const writeIdea: Writer = (ctx, h) => {
  const fictional =
    ctx.item.contentType === 'FICTIONAL' && !ctx.claims.some((c) => c.type === 'FACTUAL');
  const hook = ctx.brief.hook || (fictional ? h.p.storyHook(capital(h.topic)) : h.p.hook(h.topic));
  const cta = ctx.brief.cta || ctx.rules.style.callToAction || (fictional ? h.p.storyCta : h.p.cta);
  const creative = ctx.claims.filter((c) => c.type === 'CREATIVE' && c.text);
  const body = fictional
    ? (creative.length ? creative.map((c) => c.text) : h.p.storyBeats(h.topic)).map((t, i) =>
        h.scene('POINT', t, { transition: i % 2 ? 'SLIDE' : 'FADE' }),
      )
    : h.claimScenes();
  const intro = fictional ? '' : h.p.intro(h.topic);
  return {
    scenes: [
      h.scene('HOOK', hook, { sfx: h.fx('WHOOSH') }),
      ...(intro ? [h.scene('INTRO', intro)] : []),
      ...body,
      h.scene('CTA', cta, { sfx: h.fx('CHIME') }),
      h.scene('ENDING', h.p.ending),
    ],
    hook,
    intro,
    cta,
    ending: h.p.ending,
    keyPoints: [],
    suggestions:
      !fictional && !ctx.claims.some((c) => c.type === 'FACTUAL')
        ? ['No verified claims yet: the script only frames the topic. Verify claims to add facts.']
        : [],
    characters: [],
    fit: true,
  };
};

/**
 * The user's lines as scenes. Each sentence is matched to the verified claim it restates; a
 * sentence that looks factual but matches none is listed for review (never silently trusted).
 */
function userLines(ctx: ScriptContext, h: Helpers, lines: string[], kind: Scene['kind'] = 'POINT') {
  const unverified: string[] = [];
  const scenes = lines.map((line, i) => {
    const claimIds: string[] = [];
    for (const sentence of sentences(line)) {
      const claim = matchClaim(sentence, ctx.claims);
      if (claim) {
        if (!claimIds.includes(claim.id)) claimIds.push(claim.id);
      } else if (ctx.item.contentType !== 'FICTIONAL' && LOOKS_FACTUAL.test(sentence))
        unverified.push(firstWords(sentence, 12));
    }
    return h.scene(kind, line, {
      factual: claimIds.length > 0,
      claimIds: claimIds.slice(0, 10),
      assetId: ctx.assets[i]?.id ?? null,
      transition: i ? (['FADE', 'SLIDE', 'ZOOM'] as const)[i % 3] : 'FADE',
    });
  });
  return { scenes, unverified };
}

const writeBrief: Writer = (ctx, h) => {
  const b = ctx.brief;
  const suggestions: string[] = [];
  const lines = b.script
    ? blocks(b.script)
    : b.steps.length
      ? b.steps.map((s, i) => h.p.step(i + 1, s))
      : [];
  const { scenes: body, unverified } = userLines(ctx, h, lines);
  const facts = lines.length ? [] : h.claimScenes();
  const hook = b.hook || (b.steps.length ? h.p.stepsHook(h.topic) : h.p.hook(h.topic));
  const cta = b.cta || ctx.rules.style.callToAction || h.p.cta;
  if (!b.cta)
    suggestions.push(`No call to action given; suggested: "${cta}". Edit it if you like.`);
  if (!lines.length)
    suggestions.push(
      'Add your script or steps to shape the video; the topic was expanded for now.',
    );
  const visualScenes = body.length + facts.length;
  if (ctx.assets.length < visualScenes)
    suggestions.push(
      `${String(visualScenes - Math.min(ctx.assets.length, visualScenes))} of ${String(visualScenes)} scenes have no image of yours; pictures will be generated, or upload your own.`,
    );
  if (unverified.length)
    suggestions.push(
      `These lines state facts that are not among the verified claims, so they need your review: ${unverified.map((u) => `"${u}"`).join(', ')}.`,
    );
  return {
    scenes: [
      h.scene('HOOK', hook, { sfx: h.fx('WHOOSH') }),
      ...body,
      ...facts,
      h.scene('CTA', cta, { sfx: h.fx('CHIME') }),
    ],
    hook,
    intro: '',
    cta,
    ending: '',
    keyPoints: b.steps.slice(0, 10).map((s) => firstWords(s, 14)),
    suggestions,
    characters: [],
    fit: true,
  };
};

const CTA_LIKE =
  /\b(follow|subscribe|like|share|comment|visit|buy|order|book|call|download|sign up|join|click|link)\b/i;

const writeExact: Writer = (ctx, h) => {
  const lines = blocks(ctx.brief.script);
  const { scenes, unverified } = userLines(ctx, h, lines);
  // Kinds only label the user's lines; no text is added, removed or reworded.
  const labelled: Scene[] = scenes.map((s, i) => ({
    ...s,
    kind:
      i === 0 ? 'HOOK' : i === scenes.length - 1 && CTA_LIKE.test(s.narration) ? 'CTA' : 'POINT',
    transition: i === 0 ? 'NONE' : s.transition,
  }));
  const last = labelled[labelled.length - 1];
  const suggestions = [
    'Your script is used word for word. Suggestions below are not added to the video.',
  ];
  if (!last || last.kind !== 'CTA')
    suggestions.push('Your script has no call to action at the end. Add one if you want it.');
  if (ctx.assets.length && ctx.assets.length < labelled.length)
    suggestions.push(
      `You gave ${String(ctx.assets.length)} images or clips for ${String(labelled.length)} scenes; the rest will be generated.`,
    );
  if (unverified.length)
    suggestions.push(
      `These lines state facts that are not among the verified claims, so they need your review: ${unverified.map((u) => `"${u}"`).join(', ')}.`,
    );
  return {
    scenes: labelled,
    hook: labelled[0]?.narration.slice(0, 500) ?? '',
    intro: '',
    cta: last?.kind === 'CTA' ? last.narration.slice(0, 300) : '',
    ending: '',
    keyPoints: [],
    suggestions,
    characters: [],
    fit: false,
  };
};

const writeFootage: Writer = (ctx, h) => {
  const n = ctx.assets.length;
  const lines = ctx.brief.steps.length
    ? ctx.brief.steps
    : ctx.brief.script
      ? blocks(ctx.brief.script)
      : [];
  const shade: Shade = ctx.item.category === 'FICTION_STORYTELLING' ? 'VINTAGE' : 'WARM';
  const hook = ctx.brief.hook || h.p.footageHook(h.topic, n);
  const cta = ctx.brief.cta || ctx.rules.style.callToAction || h.p.footageCta;
  const suggestions: string[] = [];
  const body = ctx.assets.map((a, i) => {
    const text = lines[i] ?? h.p.footageLine(a.title || `${h.topic} ${String(i + 1)}`);
    const claim = matchClaim(text, ctx.claims);
    if (a.kind === 'VIDEO' && a.durationSec !== null && a.durationSec < 2)
      suggestions.push(
        `Clip ${String(i + 1)} ("${firstWords(a.title, 6)}") is under 2 seconds; it will loop. A longer clip looks better.`,
      );
    return h.scene('POINT', text, {
      assetId: a.id,
      factual: !!claim,
      claimIds: claim ? [claim.id] : [],
      transition: (['FADE', 'SLIDE', 'ZOOM'] as const)[i % 3],
      shade,
      sfx: i && i % 2 === 0 ? h.fx('WHOOSH') : null,
      motionPrompt:
        a.kind === 'VIDEO'
          ? 'use the clip as filmed'
          : (['slow push-in', 'gentle pan', 'slow pull-out'] as const)[i % 3],
      durationSec:
        a.kind === 'VIDEO' && a.durationSec ? Math.min(12, Math.max(2, a.durationSec)) : 4,
    });
  });
  if (!lines.length)
    suggestions.push(
      'Narration uses your file titles. Give each image or clip a line (steps) for a better story.',
    );
  if (lines.length > n)
    suggestions.push(
      `You wrote ${String(lines.length)} lines for ${String(n)} images or clips; the extra lines were left out.`,
    );
  return {
    scenes: [
      h.scene('HOOK', hook, {
        assetId: ctx.assets[0]?.id ?? null,
        shade: 'VIGNETTE',
        sfx: h.fx('WHOOSH'),
        transition: 'NONE',
      }),
      ...body,
      h.scene('CTA', cta, { assetId: ctx.assets[n - 1]?.id ?? null, shade, sfx: h.fx('DING') }),
    ],
    hook,
    intro: '',
    cta,
    ending: '',
    keyPoints: [],
    suggestions,
    characters: [],
    fit: !!ctx.brief.durationSec,
    keepLonger: true,
  };
};

const writeKids: Writer = (ctx, h) => {
  const mascot = ctx.brief.character ?? pick(MASCOTS, h.topic);
  const m = mascot.name.split(' ')[0] ?? mascot.name;
  const t = h.topic;
  const visual = (what: string) =>
    `original cartoon character ${mascot.description}, ${what}; bright colours, simple shapes, child-friendly, no text`;
  const line = (pair: readonly string[], speaker: string, extra: Partial<Scene> = {}) => {
    const { visualPrompt, ...rest } = extra;
    return h.scene('POINT', pair.join(' '), {
      speaker,
      shade: 'BRIGHT',
      transition: 'ZOOM',
      sfx: h.fx('POP'),
      ...rest,
      visualPrompt: visual(visualPrompt ?? `singing about ${t}`),
    });
  };
  const en = ctx.language === 'en';
  const verses: Scene[] = [];
  if (en) {
    verses.push(line(RHYME.learn(t), m, { visualPrompt: `waving hello next to ${t}` }));
    ctx.brief.steps.slice(0, RHYME.numbers.length).forEach((s, i) => {
      const [a, b] = RHYME.numbers[i] ?? ['', ''];
      verses.push(line([a, `${s}!`, b], m, { visualPrompt: `showing how to ${s}` }));
    });
    for (const c of ctx.claims.filter((x) => x.type === 'FACTUAL').slice(0, 3))
      verses.push(
        line([RHYME.fact, c.text], m, {
          factual: true,
          claimIds: [c.id],
          sfx: h.fx('SPARKLE'),
          visualPrompt: `pointing at a simple picture about ${t}`,
        }),
      );
    verses.push(
      line(RHYME.chorus(t), 'Kids', {
        sfx: h.fx('SPARKLE'),
        visualPrompt: 'dancing with happy children characters',
      }),
    );
  } else {
    verses.push(line([`आज हामी ${t} बारे सिक्छौँ!`], m));
    ctx.brief.steps.forEach((s, i) => verses.push(line([h.p.step(i + 1, s)], m)));
    for (const c of ctx.claims.filter((x) => x.type === 'FACTUAL').slice(0, 3))
      verses.push(line([c.text], m, { factual: true, claimIds: [c.id] }));
  }
  const hook = ctx.brief.hook || (en ? RHYME.open(m).join(' ') : `नमस्ते! म ${m} हुँ।`);
  const close = ctx.brief.cta || (en ? RHYME.close(t).join(' ') : 'फेरि भेटौँला, साथीहरू!');
  const suggestions = [
    `${mascot.name} is an original character${ctx.brief.character ? ' from your brief' : ' made for this video'}; lyrics and melody are original too.`,
  ];
  if (ctx.brief.hasReference)
    suggestions.push(
      'Your reference link is used only as a style note (pace, colours, energy). Nothing from it is copied.',
    );
  if (!en)
    suggestions.push(
      'Rhyming templates are English-only; the Nepali lines do not rhyme. Edit them to add rhymes.',
    );
  if (!ctx.brief.steps.length)
    suggestions.push(
      'Add steps (for example the parts of a routine) to get a counting verse for each.',
    );
  return {
    scenes: [
      h.scene('HOOK', hook, {
        speaker: m,
        visualPrompt: visual('waking up and stretching in the sunshine'),
        shade: 'BRIGHT',
        sfx: h.fx('SPARKLE'),
        transition: 'NONE',
      }),
      ...verses,
      h.scene('ENDING', close, {
        speaker: m,
        visualPrompt: visual('waving goodbye'),
        shade: 'BRIGHT',
        sfx: h.fx('CHIME'),
      }),
    ],
    hook,
    intro: '',
    cta: close,
    ending: close,
    keyPoints: [],
    suggestions,
    characters: [mascot],
    fit: !!ctx.brief.durationSec,
  };
};

const writeProduct: Writer = (ctx, h) => {
  const prod = ctx.brief.product ?? {
    name: h.topic,
    brand: '',
    highlights: [],
    price: '',
    ctaUrl: null,
  };
  const name = [prod.brand, prod.name].filter(Boolean).join(' ');
  const features = h.claimScenes({ shade: 'COOL', sfx: h.fx('WHOOSH') });
  const unverified = prod.highlights.filter((hl) => !matchClaim(hl, ctx.claims));
  const vehicle = VEHICLE.test(`${prod.name} ${ctx.item.topic} ${ctx.item.prompt}`);
  const cta =
    ctx.brief.cta || ctx.rules.style.callToAction || (vehicle ? h.p.vehicleCta : h.p.productCta);
  const hook = ctx.brief.hook || h.p.productHook(name);
  const intro = h.p.productIntro(name, features.length);
  const suggestions: string[] = [];
  if (unverified.length)
    suggestions.push(
      `Highlights not yet verified were left out of the narration: ${unverified.map((u) => `"${firstWords(u, 10)}"`).join(', ')}. Verify them to include them.`,
    );
  if (!features.length)
    suggestions.push('No verified features yet. Run research and verification to add specs.');
  if (prod.price)
    suggestions.push('The price is shown as you gave it. Check it is current before publishing.');
  if (!prod.ctaUrl)
    suggestions.push('Add a link for the call to action (shop, booking or product page).');
  if (ctx.assets.length < features.length + 2)
    suggestions.push('Upload product photos or clips for the most convincing result.');
  return {
    scenes: [
      h.scene('HOOK', hook, {
        shade: 'DUSK',
        sfx: h.fx('DRUM'),
        transition: 'NONE',
        assetId: ctx.assets[0]?.id ?? null,
      }),
      h.scene('INTRO', intro, { shade: 'COOL', assetId: ctx.assets[1]?.id ?? null }),
      ...features.map((f, i) => ({ ...f, assetId: ctx.assets[i + 2]?.id ?? null })),
      h.scene('CTA', cta, {
        onScreenText: prod.price ? h.p.price(prod.price).slice(0, 200) : firstWords(cta, 7),
        shade: 'COOL',
        sfx: h.fx('DING'),
      }),
    ],
    hook,
    intro,
    cta,
    ending: '',
    keyPoints: features.map((f) => firstWords(f.narration, 14)),
    suggestions,
    characters: [],
    fit: true,
  };
};

const WRITERS: Record<ScriptContext['mode'], Writer> = {
  IDEA: writeIdea,
  BRIEF: writeBrief,
  FOOTAGE: writeFootage,
  KIDS_RHYME: writeKids,
  EXACT_BRIEF: writeExact,
  PRODUCT: writeProduct,
};

export function heuristicScript(ctx: ScriptContext): ScriptContent {
  const p = PHRASES[ctx.language];
  const topic = bareTopic(ctx.item.topic || ctx.item.title);
  const style = ctx.defaults.visualStyle || 'clean illustrated';
  const visual = (what: string) => `${style} style scene showing ${what}; no real people, no text`;
  const sfxOn = ctx.brief.soundEffects;
  const h: Helpers = {
    p,
    topic,
    fx: (s) => (sfxOn ? s : null),
    scene: (kind, narration, extra = {}) => ({
      kind,
      narration,
      onScreenText: firstWords(narration, 7),
      visualPrompt: visual(firstWords(narration, 12)),
      motionPrompt: kind === 'HOOK' ? 'slow push-in' : 'gentle pan',
      transition: kind === 'HOOK' ? 'NONE' : 'FADE',
      durationSec: 5,
      factual: false,
      claimIds: [],
      speaker: null,
      assetId: null,
      sfx: null,
      shade: null,
      ...extra,
    }),
    claimScenes: (fx = {}) =>
      ctx.claims
        .filter((c) => c.type === 'FACTUAL' || c.text)
        .map((c) =>
          c.type === 'FACTUAL'
            ? h.scene('POINT', c.text, { factual: true, claimIds: [c.id], ...fx })
            : h.scene('POINT', c.text || p.story, fx),
        ),
  };
  const mode = ctx.mode in WRITERS ? ctx.mode : 'IDEA';
  const d = WRITERS[mode](ctx, h);
  const scenes = (
    d.fit
      ? distributeDurations(d.scenes, ctx.defaults.durationSec)
      : natural(d.scenes, d.keepLonger)
  ).slice(0, 30);
  const keyPoints = (
    d.keyPoints.length
      ? d.keyPoints
      : ctx.claims.filter((c) => c.type === 'FACTUAL').map((c) => firstWords(c.text, 14))
  ).slice(0, 10);
  const tags = [
    ...[topic, ctx.brief.product?.name ?? '', ctx.defaults.channelName]
      .filter(Boolean)
      .map(hashtag),
    ...(CATEGORY_TAGS[ctx.item.category] ?? []),
  ].filter((t) => t.length > 1);
  const uniqueTags = [...new Set(tags)].slice(0, 30);
  const link = ctx.brief.product?.ctaUrl;
  const description = [
    d.intro || d.hook,
    ...keyPoints.map((k) => `• ${k}`),
    ...(link ? [`${d.cta} ${link}`] : []),
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 5000);
  return {
    language: ctx.language,
    title: ctx.item.title,
    hook: d.hook.slice(0, 500),
    intro: d.intro.slice(0, 1000),
    keyPoints,
    scenes,
    cta: d.cta.slice(0, 300),
    ending: d.ending.slice(0, 500),
    metadata: {
      title: ctx.item.title.slice(0, 100),
      description,
      caption: `${d.hook} ${uniqueTags.join(' ')}`.trim().slice(0, 2200),
      hashtags: uniqueTags,
      thumbnailText: firstWords(ctx.item.title, 5).slice(0, 60),
    },
    mode,
    music: chooseMusic(ctx),
    characters: d.characters.slice(0, 4),
    suggestions: d.suggestions.map((s) => s.slice(0, 300)).slice(0, 12),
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
  // Only the generic IDEA framing has known equivalents; the user's own words are kept as written.
  const generic = source.mode === 'IDEA';
  const fixed: Partial<Record<Scene['kind'], string>> = generic
    ? { HOOK: p.hook(topic), INTRO: p.intro(topic), ENDING: p.ending }
    : {};
  return {
    ...source,
    language: target,
    hook: generic ? p.hook(topic) : source.hook,
    intro: generic ? p.intro(topic) : source.intro,
    ending: generic ? p.ending : source.ending,
    scenes: source.scenes.map((s) => {
      const narration = fixed[s.kind] ?? s.narration;
      return { ...s, narration, onScreenText: firstWords(narration, 7) };
    }),
    metadata: {
      ...source.metadata,
      caption: `${generic ? p.hook(topic) : source.hook} ${source.metadata.hashtags.join(' ')}`
        .trim()
        .slice(0, 2200),
    },
  };
}
