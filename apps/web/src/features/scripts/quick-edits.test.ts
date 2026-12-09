import { EMPTY_SCRIPT_BRIEF, heuristicScript, scriptContentSchema } from '@uvs/ai-core';
import { describe, expect, it } from 'vitest';
import { applyQuickEdit, QUICK_EDITS, type QuickEdit } from './quick-edits';

const script = heuristicScript({
  language: 'en',
  mode: 'IDEA',
  brief: EMPTY_SCRIPT_BRIEF,
  assets: [],
  item: {
    title: 'Why cats purr',
    topic: 'purring',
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
  defaults: { channelName: '', durationSec: 30, visualStyle: '', tone: '' },
  audience: null,
  template: { customInstructions: '' },
  claims: [],
  instructions: '',
  references: { contextSnapshotId: null, researchSnapshotId: null, verificationSnapshotId: null },
});
const total = (c: typeof script) => c.scenes.reduce((n, s) => n + s.durationSec, 0);
const words = (c: typeof script) => c.scenes.map((s) => s.narration);

describe('quick edits', () => {
  it('every edit keeps a valid script and never changes a spoken word it keeps', () => {
    for (const edit of Object.keys(QUICK_EDITS) as QuickEdit[]) {
      const out = applyQuickEdit(script, edit);
      expect(scriptContentSchema.safeParse(out).success).toBe(true);
      for (const line of words(out)) expect(words(script)).toContain(line);
    }
  });

  it('tighter drops the closing line and shortens every scene', () => {
    expect(script.scenes.some((s) => s.kind === 'ENDING')).toBe(true);
    const out = applyQuickEdit(script, 'tighter');
    expect(out.scenes.some((s) => s.kind === 'ENDING')).toBe(false);
    expect(total(out)).toBeLessThan(total(script) * 0.85);
  });

  it('faster cuts hard and speeds the music; calmer fades and slows it', () => {
    const fast = applyQuickEdit(script, 'faster');
    expect(fast.scenes.slice(1).every((s) => s.transition === 'CUT')).toBe(true);
    if (script.music.mood !== 'NONE')
      expect(fast.music.bpm).toBe(Math.min(180, script.music.bpm + 15));
    const calm = applyQuickEdit(script, 'calmer');
    expect(calm.scenes.slice(1).every((s) => s.transition === 'FADE')).toBe(true);
    expect(calm.music.mood).toBe('CALM');
    expect(total(calm)).toBeGreaterThan(total(script));
    expect(applyQuickEdit(script, 'noMusic').music.mood).toBe('NONE');
  });

  it('keeps lengths and tempo inside the limits however often it is applied', () => {
    let c = script;
    for (let i = 0; i < 30; i++) c = applyQuickEdit(c, 'tighter');
    expect(c.scenes.every((s) => s.durationSec >= 1)).toBe(true);
    for (let i = 0; i < 30; i++) c = applyQuickEdit(c, 'faster');
    expect(c.music.bpm).toBeLessThanOrEqual(180);
    for (let i = 0; i < 30; i++) c = applyQuickEdit(c, 'calmer');
    expect(c.music.bpm).toBeGreaterThanOrEqual(60);
    expect(c.scenes.every((s) => s.durationSec <= 120)).toBe(true);
    expect(scriptContentSchema.safeParse(c).success).toBe(true);
  });
});
