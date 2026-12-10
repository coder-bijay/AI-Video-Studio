import type { ScriptContent } from '@uvs/ai-core';
import { describe, expect, it } from 'vitest';
import { swapHook } from './hooks';

const scene = (kind: string, narration: string, onScreenText = '') => ({
  kind,
  narration,
  onScreenText,
});
const content = (scenes: ReturnType<typeof scene>[], hook = 'Old hook?') =>
  ({ hook, hookVariants: ['New one!', 'Another.'], scenes }) as unknown as ScriptContent;

describe('swapHook', () => {
  it('speaks the chosen hook in the HOOK scene and keeps the old one as an option', () => {
    const c = swapHook(
      content([scene('INTRO', 'Hi'), scene('HOOK', 'Old hook?', 'Old hook?'), scene('POINT', 'x')]),
      0,
    );
    expect(c.hook).toBe('New one!');
    expect(c.hookVariants).toEqual(['Old hook?', 'Another.']);
    expect(c.scenes.map((s) => s.narration)).toEqual(['Hi', 'New one!', 'x']);
    expect(c.scenes[1]?.onScreenText).toBe('New one!');
    // Swapping back restores the original.
    expect(swapHook(c, 0).scenes[1]?.narration).toBe('Old hook?');
  });

  it('uses the first scene when it says the hook, and leaves other on-screen text alone', () => {
    const c = swapHook(content([scene('POINT', 'Old hook?', 'Cats!'), scene('POINT', 'y')]), 1);
    expect(c.scenes.map((s) => [s.narration, s.onScreenText])).toEqual([
      ['Another.', 'Cats!'],
      ['y', ''],
    ]);
  });

  it('ignores an option that does not exist', () => {
    const c = content([scene('HOOK', 'Old hook?')]);
    expect(swapHook(c, 5)).toBe(c);
  });
});
