import { describe, expect, it } from 'vitest';
import { EMPTY_SCRIPT_BRIEF, type ScriptContext } from './context.js';
import { heuristicScript } from './heuristic.js';
import { applyReferenceRhythm } from './rhythm.js';
import { scriptContentSchema } from './schema.js';

const footage = (n: number): ScriptContext => ({
  language: 'en',
  mode: 'FOOTAGE',
  assets: Array.from({ length: n }, (_, i) => ({
    id: `a${String(i)}`,
    kind: 'IMAGE' as const,
    title: `Beach shot ${String(i)}`,
    tags: [],
    durationSec: null,
  })),
  item: {
    title: 'Our beach day',
    topic: 'beach day',
    prompt: 'A beach day montage',
    contentType: 'FICTIONAL',
    category: 'GENERAL',
    riskLevel: 'LOW',
  },
  rules: {
    safety: {},
    style: { tone: 'friendly', readingLevel: 'Grade 5', callToAction: '' },
    disclosure: { aiGeneratedLabel: true },
  },
  defaults: { channelName: '', durationSec: 30, visualStyle: '', tone: 'friendly' },
  audience: null,
  template: { customInstructions: '' },
  claims: [],
  instructions: '',
  references: { contextSnapshotId: null, researchSnapshotId: null, verificationSnapshotId: null },
  brief: { ...EMPTY_SCRIPT_BRIEF },
});

describe('applyReferenceRhythm', () => {
  it('times scenes to the reference shots, cuts hard and speeds up the music for a fast edit', () => {
    const base = heuristicScript(footage(4));
    const out = applyReferenceRhythm(base, {
      shotLengths: [1.5, 2, 0.6],
      avgShotSec: 1.4,
      pace: 'FAST',
      aspect: '9:16',
    });
    expect(scriptContentSchema.safeParse(out).success).toBe(true);
    const point = out.scenes.filter((s) => s.assetId);
    expect(point.length).toBeGreaterThan(0);
    expect(out.scenes.map((s) => s.durationSec)).toEqual(
      out.scenes.map((_, i) => Math.max(1, [1.5, 2, 0.6][i % 3] ?? 0)),
    );
    expect(out.scenes.slice(1).every((s) => s.transition === 'CUT')).toBe(true);
    if (out.music.mood !== 'NONE') expect(out.music.bpm).toBeGreaterThanOrEqual(124);
    expect(out.suggestions[0]).toMatch(/Paced like your reference: 3 shots/);
    // Content is untouched: only timing changes.
    expect(out.scenes.map((s) => s.narration)).toEqual(base.scenes.map((s) => s.narration));
  });

  it('fades between long shots and tells the user when the reference has more cuts', () => {
    const base = heuristicScript(footage(2));
    const shots = Array.from({ length: 40 }, () => 7);
    const out = applyReferenceRhythm(base, {
      shotLengths: shots,
      avgShotSec: 7,
      pace: 'SLOW',
      aspect: '16:9',
    });
    expect(out.scenes.slice(1).every((s) => s.transition === 'FADE')).toBe(true);
    expect(out.scenes.every((s) => s.durationSec === 7)).toBe(true);
    expect(out.suggestions.some((s) => s.includes('40 shots'))).toBe(true);
    expect(out.suggestions.length).toBeLessThanOrEqual(12);
  });

  it('leaves a script alone when the reference has no shots', () => {
    const base = heuristicScript(footage(2));
    expect(
      applyReferenceRhythm(base, { shotLengths: [], avgShotSec: 1, pace: 'FAST', aspect: '1:1' }),
    ).toBe(base);
  });
});
