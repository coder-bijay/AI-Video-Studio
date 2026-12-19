import { describe, expect, it } from 'vitest';
import { EMPTY_SCRIPT_BRIEF, type ScriptContext } from './context.js';
import { heuristicScript } from './heuristic.js';
import {
  canLengthen,
  fitClipScenes,
  isTooShort,
  lengthInstruction,
  requestedSeconds,
  scriptTimeoutMs,
  withoutSilence,
} from './length.js';

const ctx = (durationSec: number, over: Partial<ScriptContext> = {}): ScriptContext => ({
  language: 'en',
  mode: 'IDEA',
  brief: EMPTY_SCRIPT_BRIEF,
  assets: [],
  item: {
    title: 'Bees',
    topic: 'bees',
    prompt: '',
    contentType: 'FICTIONAL',
    category: 'ANIMALS_NATURE',
    riskLevel: 'LOW',
  },
  rules: {
    safety: {},
    style: { tone: '', readingLevel: '', callToAction: '' },
    disclosure: { aiGeneratedLabel: true },
  },
  defaults: { channelName: '', durationSec, visualStyle: '', tone: '' },
  audience: null,
  template: { customInstructions: '' },
  claims: [],
  instructions: '',
  references: { contextSnapshotId: null, researchSnapshotId: null, verificationSnapshotId: null },
  ...over,
});

describe('requestedSeconds', () => {
  it.each([
    ['Explain to kids how bees make honey, about 45 seconds', 45],
    ['Make a 5-minute video about bees', 300],
    ['a 3 minute kids bedtime story', 180],
    ['Create a 90 second explainer on tides', 90],
    ['How tides work. Length: 2 minutes. Keep it fun.', 120],
    ['Something lasting about 4 min on volcanoes', 240],
    ['मौरीको बारेमा ३ मिनेटको भिडियो', 180],
  ])('reads the length in "%s"', (text, sec) => {
    expect(requestedSeconds(text)).toBe(sec);
  });

  it.each([
    'How to boil eggs for 10 minutes without cracking',
    'Why the 100 m sprint is hard',
    'Explain why light takes 8 minutes to reach us',
    'A 2 second video',
    'A 45 minute video',
    'Bees',
  ])('finds no length in "%s"', (text) => {
    expect(requestedSeconds(text)).toBeNull();
  });
});

describe('long scripts', () => {
  it('asks for a word count, and for chapters only in long videos', () => {
    expect(lengthInstruction(ctx(60))).toContain('about 140 words');
    expect(lengthInstruction(ctx(60))).not.toContain('chapter');
    expect(lengthInstruction(ctx(300))).toContain('about 6 chapters');
    expect(lengthInstruction(ctx(300))).toContain('about 38 scenes');
    expect(lengthInstruction(ctx(300, { mode: 'EXACT_BRIEF' }))).toBe('');
    expect(lengthInstruction(ctx(300, { mode: 'FOOTAGE' }))).toBe('');
  });

  it('judges length by the words, not by the planned seconds', () => {
    const c = heuristicScript(ctx(60));
    const padded = { ...c, scenes: c.scenes.map((s) => ({ ...s, durationSec: 60 })) };
    expect(isTooShort(padded, ctx(300))).toBe(true);
    expect(isTooShort(c, ctx(10))).toBe(false);
    expect(isTooShort(c, ctx(300, { mode: 'EXACT_BRIEF' }))).toBe(false);
    const cut = withoutSilence(padded);
    expect(Math.max(...cut.scenes.map((s) => s.durationSec))).toBeLessThan(30);
    expect(cut.scenes.map((s) => s.narration)).toEqual(c.scenes.map((s) => s.narration));
  });

  it('never asks for more words where they would need more verified facts', () => {
    const factual = { ...ctx(300).item, contentType: 'FACTUAL' };
    expect(canLengthen(ctx(300, { item: factual }))).toBe(false);
    expect(canLengthen(ctx(300, { item: factual, factCheck: false }))).toBe(true);
    expect(canLengthen(ctx(300))).toBe(true);
  });

  it('holds a clip no longer than it lasts, 12 s at most, but as long as its words need', () => {
    const c = heuristicScript(ctx(60));
    const [base] = c.scenes;
    if (!base) throw new Error('no scene');
    const fit = (clipSec: number | null, words: number, durationSec = 30) =>
      fitClipScenes(
        {
          ...c,
          scenes: [{ ...base, assetId: 'a', durationSec, narration: 'word '.repeat(words).trim() }],
        },
        [{ id: 'a', kind: 'VIDEO', durationSec: clipSec }],
      ).scenes[0]?.durationSec;
    expect(fit(24, 5)).toBe(12);
    expect(fit(6, 5)).toBe(6);
    expect(fit(null, 5)).toBe(12);
    expect(fit(6, 40)).toBe(17);
    expect(fit(24, 5, 4)).toBe(4);
    // Photos and generated pictures are left alone.
    expect(fitClipScenes({ ...c, scenes: [{ ...base, durationSec: 30 }] }, []).scenes[0]).toEqual({
      ...base,
      durationSec: 30,
    });
  });

  it('gives the AI more time for a long script', () => {
    expect(scriptTimeoutMs(60)).toBeUndefined();
    expect(scriptTimeoutMs(300)).toBe(180_000);
    expect(scriptTimeoutMs(600)).toBe(240_000);
  });
});
