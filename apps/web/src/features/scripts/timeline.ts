import { MAX_SCENES } from '@uvs/shared-types';
import type { Scene, ScriptContent } from './api';

/** The script schema's limits on scenes. */
export { MAX_SCENES };
export const MIN_SCENE_SEC = 1;
export const MAX_SCENE_SEC = 120;

const clampSec = (n: number) =>
  Math.min(MAX_SCENE_SEC, Math.max(MIN_SCENE_SEC, Math.round(n * 10) / 10));

/** Moves scene `from` to position `to`; out-of-range moves change nothing. */
export function moveScene(c: ScriptContent, from: number, to: number): ScriptContent {
  if (from === to || from < 0 || to < 0 || from >= c.scenes.length || to >= c.scenes.length)
    return c;
  const scenes = [...c.scenes];
  const [moved] = scenes.splice(from, 1);
  if (!moved) return c;
  scenes.splice(to, 0, moved);
  return { ...c, scenes };
}

/** A copy of the scene right after it (same claims, so a factual copy stays traceable). */
export function duplicateScene(c: ScriptContent, i: number): ScriptContent {
  const s = c.scenes[i];
  if (!s || c.scenes.length >= MAX_SCENES) return c;
  const scenes = [...c.scenes];
  scenes.splice(i + 1, 0, { ...s, claimIds: [...s.claimIds] });
  return { ...c, scenes };
}

/** Removes a scene; the last one cannot be removed. */
export function deleteScene(c: ScriptContent, i: number): ScriptContent {
  if (c.scenes.length <= 1 || i < 0 || i >= c.scenes.length) return c;
  return { ...c, scenes: c.scenes.filter((_, n) => n !== i) };
}

/** A new, non-factual scene after `i`, with a placeholder line to replace. */
export function addSceneAfter(c: ScriptContent, i: number): ScriptContent {
  if (c.scenes.length >= MAX_SCENES) return c;
  const prev = c.scenes[i];
  const scene: Scene = {
    kind: 'POINT',
    narration: 'New scene: write the line here.',
    onScreenText: '',
    visualPrompt: prev?.visualPrompt ?? '',
    motionPrompt: 'slow push-in',
    transition: prev?.transition ?? 'FADE',
    durationSec: 4,
    factual: false,
    claimIds: [],
    speaker: null,
    assetId: null,
    sfx: null,
    shade: prev?.shade ?? null,
    clipStartSec: null,
    chapter: null,
  };
  const scenes = [...c.scenes];
  scenes.splice(Math.min(Math.max(i + 1, 0), scenes.length), 0, scene);
  return { ...c, scenes };
}

export function setSceneDuration(c: ScriptContent, i: number, sec: number): ScriptContent {
  if (!c.scenes[i] || !Number.isFinite(sec)) return c;
  return {
    ...c,
    scenes: c.scenes.map((s, n) => (n === i ? { ...s, durationSec: clampSec(sec) } : s)),
  };
}

/** Undo/redo stacks around the draft. Consecutive edits to the same field merge into one step. */
export interface History {
  past: ScriptContent[];
  present: ScriptContent;
  future: ScriptContent[];
  /** Key of the last edit, so typing in one field is a single undo step. */
  lastKey: string | null;
}

export const HISTORY_LIMIT = 100;

export const startHistory = (present: ScriptContent): History => ({
  past: [],
  present,
  future: [],
  lastKey: null,
});

export function record(h: History, next: ScriptContent, key: string | null = null): History {
  if (next === h.present) return h;
  if (key && key === h.lastKey) return { ...h, present: next, future: [] };
  return {
    past: [...h.past, h.present].slice(-HISTORY_LIMIT),
    present: next,
    future: [],
    lastKey: key,
  };
}

export function undo(h: History): History {
  const prev = h.past.at(-1);
  if (!prev) return h;
  return {
    past: h.past.slice(0, -1),
    present: prev,
    future: [h.present, ...h.future],
    lastKey: null,
  };
}

export function redo(h: History): History {
  const next = h.future[0];
  if (!next) return h;
  return { past: [...h.past, h.present], present: next, future: h.future.slice(1), lastKey: null };
}
