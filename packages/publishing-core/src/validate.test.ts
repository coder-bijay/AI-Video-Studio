import { describe, expect, it } from 'vitest';
import { checkDestination, type DestinationInput } from './validate.js';

const d = (o: Partial<DestinationInput> = {}): DestinationInput => ({
  title: 'Why cats purr',
  caption: 'Cats purr for many reasons.',
  hashtags: ['cats'],
  privacy: 'public',
  coverTimeSec: null,
  thumbnailAssetId: null,
  madeForKids: false,
  ...o,
});
const vertical = { durationSec: 45, sizeBytes: 20e6, width: 1080, height: 1920 };
const fields = (r: { errors: { field: string }[] }) => r.errors.map((e) => e.field);

describe('checkDestination (P12-BE-02, P12-QA-04 restrictions)', () => {
  it('accepts a normal Short', () => {
    expect(checkDestination('YOUTUBE', d(), vertical, null)).toEqual({ errors: [], warnings: [] });
  });
  it('enforces YouTube title, characters and visibility', () => {
    expect(fields(checkDestination('YOUTUBE', d({ title: '' }), vertical, null))).toEqual([
      'title',
    ]);
    expect(
      fields(checkDestination('YOUTUBE', d({ title: 'x'.repeat(101) }), vertical, null)),
    ).toEqual(['title']);
    expect(fields(checkDestination('YOUTUBE', d({ title: 'a <b>' }), vertical, null))).toEqual([
      'title',
    ]);
    expect(fields(checkDestination('YOUTUBE', d({ privacy: 'friends' }), vertical, null))).toEqual([
      'privacy',
    ]);
    expect(fields(checkDestination('YOUTUBE', d({ privacy: null }), vertical, null))).toEqual([
      'privacy',
    ]);
    expect(fields(checkDestination('YOUTUBE', d({ coverTimeSec: 3 }), vertical, null))).toEqual([
      'coverTimeSec',
    ]);
    const long = checkDestination('YOUTUBE', d(), { ...vertical, durationSec: 240 }, null);
    expect(long.errors).toEqual([]);
    expect(long.warnings[0]?.message).toMatch(/not a Short/);
    expect(
      fields(checkDestination('YOUTUBE', d(), { ...vertical, durationSec: 1000 }, null)),
    ).toEqual(['video']);
  });
  it('enforces Instagram rules', () => {
    const ok = checkDestination('INSTAGRAM', d({ privacy: null, title: '' }), vertical, null);
    expect(ok.errors).toEqual([]);
    expect(
      fields(checkDestination('INSTAGRAM', d({ privacy: 'public', title: '' }), vertical, null)),
    ).toEqual(['privacy']);
    expect(
      fields(
        checkDestination('INSTAGRAM', d({ privacy: null }), { ...vertical, durationSec: 2 }, null),
      ),
    ).toEqual(['video']);
    expect(
      fields(
        checkDestination('INSTAGRAM', d({ privacy: null, thumbnailAssetId: 'x' }), vertical, null),
      ),
    ).toEqual(['thumbnailAssetId']);
    expect(
      fields(checkDestination('INSTAGRAM', d({ privacy: null, coverTimeSec: 99 }), vertical, null)),
    ).toEqual(['coverTimeSec']);
    expect(
      fields(
        checkDestination(
          'INSTAGRAM',
          d({ privacy: null, caption: 'x'.repeat(2195), hashtags: ['cats', 'dogs'] }),
          vertical,
          null,
        ),
      ),
    ).toEqual(['caption']);
    expect(
      fields(
        checkDestination(
          'INSTAGRAM',
          d({ privacy: null, hashtags: Array.from({ length: 31 }, (_, i) => `t${String(i)}`) }),
          vertical,
          null,
        ),
      ),
    ).toContain('hashtags');
    const landscape = checkDestination(
      'INSTAGRAM',
      d({ privacy: null, title: '' }),
      { ...vertical, width: 1920, height: 1080 },
      null,
    );
    expect(landscape.warnings.map((w) => w.field)).toEqual(['video']);
  });
  it('uses the TikTok account’s own privacy options and maximum length', () => {
    const limits = {
      privacy: ['SELF_ONLY', 'MUTUAL_FOLLOW_FRIENDS'],
      maxDurationSec: 60,
      canPost: true,
      reason: null,
    };
    expect(
      checkDestination('TIKTOK', d({ privacy: 'SELF_ONLY', title: '' }), vertical, limits).errors,
    ).toEqual([]);
    expect(
      fields(
        checkDestination(
          'TIKTOK',
          d({ privacy: 'PUBLIC_TO_EVERYONE', title: '' }),
          vertical,
          limits,
        ),
      ),
    ).toEqual(['privacy']);
    expect(
      fields(checkDestination('TIKTOK', d({ privacy: null, title: '' }), vertical, limits)),
    ).toEqual(['privacy']);
    expect(
      fields(
        checkDestination(
          'TIKTOK',
          d({ privacy: 'SELF_ONLY', title: '' }),
          { ...vertical, durationSec: 75 },
          limits,
        ),
      ),
    ).toEqual(['video']);
    expect(
      fields(
        checkDestination('TIKTOK', d({ privacy: 'SELF_ONLY', title: '' }), vertical, {
          ...limits,
          canPost: false,
          reason: 'Daily cap reached',
        }),
      ),
    ).toEqual(['account']);
  });
});
