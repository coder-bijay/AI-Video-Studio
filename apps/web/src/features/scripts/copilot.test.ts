import { EMPTY_SCRIPT_BRIEF, heuristicScript, scriptContentSchema } from '@uvs/ai-core';
import { describe, expect, it } from 'vitest';
import { COPILOT_EXAMPLES, runCopilot, splitInstructions } from './copilot';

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

const ok = (input: string, from = script) => {
  const r = runCopilot(from, input);
  if (!r.ok) throw new Error(r.error);
  expect(scriptContentSchema.safeParse(r.content).success).toBe(true);
  return r;
};
const narr = (c: typeof script) => c.scenes.map((s) => s.narration);

describe('tell the editor', () => {
  it('starts from a script with several scenes', () => {
    expect(script.scenes.length).toBeGreaterThanOrEqual(4);
  });

  it('follows every example and keeps a valid script', () => {
    for (const ex of COPILOT_EXAMPLES) expect(runCopilot(script, ex).ok, ex).toBe(true);
  });

  it('deletes, duplicates, adds and moves scenes by number or word', () => {
    const n = script.scenes.length;
    expect(ok('delete scene 2').content.scenes).toHaveLength(n - 1);
    expect(narr(ok('remove the last scene').content)).toEqual(narr(script).slice(0, -1));
    expect(ok('duplicate scene 1').content.scenes).toHaveLength(n + 1);
    expect(ok('add a scene after scene 2').content.scenes).toHaveLength(n + 1);
    expect(ok('add a scene at the end').content.scenes).toHaveLength(n + 1);
    const moved = ok('move scene 3 to the start').content;
    expect(moved.scenes[0]?.narration).toBe(script.scenes[2]?.narration);
    expect(ok('move the first scene down').content.scenes[1]?.narration).toBe(
      script.scenes[0]?.narration,
    );
    expect(ok('move scene 1 to position 3').content.scenes[2]?.narration).toBe(
      script.scenes[0]?.narration,
    );
  });

  it('swaps two scenes and leaves the rest in place', () => {
    const out = ok('swap scenes 1 and 3').content;
    expect(narr(out)).toEqual([
      script.scenes[2]?.narration,
      script.scenes[1]?.narration,
      script.scenes[0]?.narration,
      ...narr(script).slice(3),
    ]);
    expect(narr(ok('swap the last scene with scene 1').content)[0]).toBe(narr(script).at(-1));
  });

  it('sets lengths, transitions, music, looks and sounds', () => {
    expect(ok('make scene 2 6 seconds').content.scenes[1]?.durationSec).toBe(6);
    expect(ok('Scene 2 to 4.5 sec').content.scenes[1]?.durationSec).toBe(4.5);
    const before = script.scenes[0]?.durationSec ?? 0;
    expect(ok('make scene 1 longer').content.scenes[0]?.durationSec).toBeGreaterThan(before);
    const fades = ok('use fade transitions').content;
    expect(fades.scenes.slice(1).every((s) => s.transition === 'FADE')).toBe(true);
    expect(fades.scenes[0]?.transition).toBe(script.scenes[0]?.transition);
    expect(ok('zoom into scene 2').content.scenes[1]?.transition).toBe('ZOOM');
    expect(ok('epic music').content.music.mood).toBe('EPIC');
    expect(ok('music 100 bpm').content.music.bpm).toBe(100);
    expect(ok('no music').content.music.mood).toBe('NONE');
    expect(ok('warm look on scene 2').content.scenes[1]?.shade).toBe('WARM');
    expect(ok('vintage look').content.scenes.every((s) => s.shade === 'VINTAGE')).toBe(true);
    expect(ok('add a whoosh to scene 3').content.scenes[2]?.sfx).toBe('WHOOSH');
    expect(ok('no sound effects').content.scenes.every((s) => s.sfx === null)).toBe(true);
  });

  it("keeps the user's own words for text and title", () => {
    const out = ok('scene 2 text: Try THIS, at home!').content;
    expect(out.scenes[1]?.onScreenText).toBe('Try THIS, at home!');
    expect(ok('title: "Purring, explained"').content.title).toBe('Purring, explained');
  });

  it('runs several instructions in order as one change', () => {
    const r = ok('Please delete scene 1, make scene 1 5 seconds and use cuts. Then calm music');
    expect(r.done).toEqual([
      'Deleted scene 1',
      'Set scene 1 to 5 s',
      'Cut between every scene',
      'Calm music',
    ]);
    // "scene 1" in the second step is the scene that is first after the delete.
    expect(r.content.scenes[0]?.narration).toBe(script.scenes[1]?.narration);
    expect(r.content.scenes[0]?.durationSec).toBe(5);
  });

  it('explains instead of guessing', () => {
    const unknown = runCopilot(script, 'make it pop like a movie trailer');
    expect(unknown).toMatchObject({ ok: false });
    expect(!unknown.ok && unknown.error).toContain('didn’t understand');
    expect(runCopilot(script, 'delete scene 40')).toEqual({
      ok: false,
      error: `There is no scene 40; this script has ${String(script.scenes.length)}.`,
    });
    expect(runCopilot(script, 'make scene 1 500 seconds')).toMatchObject({ ok: false });
    expect(runCopilot(script, 'move scene 1 up')).toMatchObject({ ok: false });
    expect(runCopilot(script, '  ')).toMatchObject({ ok: false });
    // Nothing is half-applied: a later failure returns no content at all.
    expect(runCopilot(script, 'delete scene 1, delete scene 99')).toMatchObject({ ok: false });
  });

  it('splits on commas and "and" but not inside "swap 1 and 2" or text', () => {
    expect(splitInstructions('swap scenes 1 and 2 and delete scene 3')).toEqual([
      'swap scenes 1 and 2',
      'delete scene 3',
    ]);
    expect(splitInstructions('faster, scene 2 text: salt, pepper and oil')).toEqual([
      'faster',
      'scene 2 text: salt, pepper and oil',
    ]);
  });
});
