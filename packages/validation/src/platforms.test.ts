import { describe, expect, it } from 'vitest';
import {
  formatsForPlatforms,
  OUTPUT_PRESET_LABELS,
  OUTPUT_PRESETS,
  PLATFORM_TARGETS,
  type PlatformTarget,
  renderVideoSchema,
} from './index.js';

describe('platform targets', () => {
  it('cover every chosen platform with as few frames as possible, main frame first', () => {
    expect(formatsForPlatforms(['TIKTOK', 'YOUTUBE_SHORTS', 'INSTAGRAM_REELS'])).toEqual({
      output: 'portrait-1080',
      extraOutputs: [],
    });
    expect(formatsForPlatforms(['YOUTUBE', 'TIKTOK', 'INSTAGRAM_FEED', 'FACEBOOK'])).toEqual({
      output: 'landscape-1080',
      extraOutputs: ['portrait-1080', 'feed-1080', 'square-1080'],
    });
    expect(formatsForPlatforms([])).toBeNull();
  });

  it('every platform at once is a valid render request', () => {
    const all = formatsForPlatforms(Object.keys(PLATFORM_TARGETS) as PlatformTarget[]);
    expect(renderVideoSchema.safeParse(all).success).toBe(true);
  });

  it('every preset has a label and even width and height (H.264 needs them)', () => {
    for (const [k, v] of Object.entries(OUTPUT_PRESETS)) {
      expect(OUTPUT_PRESET_LABELS[k as keyof typeof OUTPUT_PRESETS]).toBeTruthy();
      expect(v.width % 2).toBe(0);
      expect(v.height % 2).toBe(0);
    }
  });
});
