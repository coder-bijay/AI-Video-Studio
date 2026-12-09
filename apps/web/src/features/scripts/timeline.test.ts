import { EMPTY_SCRIPT_BRIEF, heuristicScript, scriptContentSchema } from '@uvs/ai-core';
import { describe, expect, it } from 'vitest';
import {
  addSceneAfter,
  deleteScene,
  duplicateScene,
  MAX_SCENES,
  moveScene,
  record,
  redo,
  setSceneDuration,
  startHistory,
  undo,
} from './timeline';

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
const lines = (c: typeof script) => c.scenes.map((s) => s.narration);
const valid = (c: typeof script) => {
  expect(scriptContentSchema.safeParse(c).success).toBe(true);
};

describe('timeline operations', () => {
  it('moves a scene and ignores moves out of range', () => {
    const n = script.scenes.length;
    expect(n).toBeGreaterThan(2);
    const moved = moveScene(script, 0, n - 1);
    expect(lines(moved)).toEqual([...lines(script).slice(1), lines(script)[0]]);
    expect(moveScene(script, 0, n)).toBe(script);
    expect(moveScene(script, -1, 0)).toBe(script);
    valid(moved);
  });

  it('duplicates, adds and deletes scenes within the schema limits', () => {
    const dup = duplicateScene(script, 1);
    expect(dup.scenes).toHaveLength(script.scenes.length + 1);
    expect(dup.scenes[2]).toEqual(script.scenes[1]);
    expect(dup.scenes[2]).not.toBe(script.scenes[1]);
    valid(dup);

    const added = addSceneAfter(script, 0);
    expect(added.scenes[1]).toMatchObject({ kind: 'POINT', factual: false, claimIds: [] });
    valid(added);

    const del = deleteScene(script, 0);
    expect(lines(del)).toEqual(lines(script).slice(1));
    const one = { ...script, scenes: script.scenes.slice(0, 1) };
    expect(deleteScene(one, 0)).toBe(one);

    let full = script;
    while (full.scenes.length < MAX_SCENES) full = addSceneAfter(full, 0);
    expect(addSceneAfter(full, 0)).toBe(full);
    expect(duplicateScene(full, 0)).toBe(full);
    valid(full);
  });

  it('keeps scene lengths between 1 and 120 seconds', () => {
    expect(setSceneDuration(script, 0, 0.2).scenes[0]?.durationSec).toBe(1);
    expect(setSceneDuration(script, 0, 500).scenes[0]?.durationSec).toBe(120);
    expect(setSceneDuration(script, 0, 2.345).scenes[0]?.durationSec).toBe(2.3);
    expect(setSceneDuration(script, 0, Number.NaN)).toBe(script);
  });
});

describe('undo and redo', () => {
  it('steps back and forward, and a new edit clears redo', () => {
    let h = startHistory(script);
    h = record(h, deleteScene(h.present, 0));
    h = record(h, deleteScene(h.present, 0));
    expect(h.present.scenes).toHaveLength(script.scenes.length - 2);
    h = undo(h);
    expect(h.present.scenes).toHaveLength(script.scenes.length - 1);
    h = undo(h);
    expect(h.present).toBe(script);
    expect(undo(h)).toBe(h);
    h = redo(h);
    expect(h.present.scenes).toHaveLength(script.scenes.length - 1);
    h = record(h, duplicateScene(h.present, 0));
    expect(h.future).toEqual([]);
    expect(redo(h)).toBe(h);
  });

  it('merges typing in one field into a single step', () => {
    let h = startHistory(script);
    const typed = (text: string) => ({ ...h.present, title: text });
    h = record(h, typed('A'), 'title');
    h = record(h, typed('AB'), 'title');
    h = record(h, typed('ABC'), 'title');
    expect(h.past).toHaveLength(1);
    h = undo(h);
    expect(h.present.title).toBe(script.title);
  });
});
