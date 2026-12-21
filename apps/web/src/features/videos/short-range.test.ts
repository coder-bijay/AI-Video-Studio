import { describe, expect, it } from 'vitest';
import { longestFit, rangeSeconds } from './short-range';

const scenes = [
  { startSec: 0, durationSec: 20.5 },
  { startSec: 20, durationSec: 20 },
  { startSec: 40, durationSec: 20 },
  { startSec: 60, durationSec: 70 },
];

describe('Shorts range', () => {
  it('adds up whole scenes and stops where the next one begins', () => {
    expect(rangeSeconds(scenes, 1, 1)).toBe(20);
    expect(rangeSeconds(scenes, 2, 3)).toBe(40);
    expect(rangeSeconds(scenes, 4, 4)).toBe(70);
  });
  it('knows nothing about backwards, missing or untimed scenes', () => {
    expect(rangeSeconds(scenes, 3, 2)).toBeNull();
    expect(rangeSeconds(scenes, 1, 9)).toBeNull();
    expect(rangeSeconds([{ startSec: null, durationSec: null }], 1, 1)).toBeNull();
  });
  it('suggests as many scenes as fit in a minute', () => {
    expect(longestFit(scenes, 1)).toBe(3);
    expect(longestFit(scenes, 4)).toBe(4);
    expect(longestFit([], 1)).toBe(1);
  });
});
