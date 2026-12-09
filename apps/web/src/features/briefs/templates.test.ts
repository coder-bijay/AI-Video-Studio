import { briefIssues, videoBriefSchema } from '@uvs/validation';
import { describe, expect, it } from 'vitest';
import { VIDEO_TEMPLATES } from './templates';

describe('video templates', () => {
  it('each is a valid brief with unique ids, and ready to add except where it asks for media', () => {
    expect(new Set(VIDEO_TEMPLATES.map((t) => t.id)).size).toBe(VIDEO_TEMPLATES.length);
    for (const t of VIDEO_TEMPLATES) {
      const brief = videoBriefSchema.parse(t.brief);
      const issues = briefIssues(t.mode, brief).map((i) => i.path.join('.'));
      // Footage needs the user's own photos or clips; every other template can be added as is.
      expect(issues).toEqual(t.mode === 'FOOTAGE' ? ['brief.assetIds'] : []);
      expect(t.title.length).toBeGreaterThan(0);
      expect(t.title.length).toBeLessThanOrEqual(200);
    }
  });

  it('covers every way of starting a video from the brief', () => {
    expect(new Set(VIDEO_TEMPLATES.map((t) => t.mode))).toEqual(
      new Set(['IDEA', 'BRIEF', 'FOOTAGE', 'KIDS_RHYME', 'EXACT_BRIEF', 'PRODUCT']),
    );
  });
});
