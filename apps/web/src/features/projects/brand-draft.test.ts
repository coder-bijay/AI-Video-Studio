import { describe, expect, it } from 'vitest';
import { brandFromDraft } from './brand-draft';

describe('brandFromDraft', () => {
  it('normalises a valid draft', () => {
    expect(
      brandFromDraft({ accentColor: '#00c2ff', captionStyle: 'BOX', endCard: '  Follow us ' }),
    ).toEqual({ brand: { accentColor: '#00C2FF', captionStyle: 'BOX', endCard: 'Follow us' } });
  });
  it('explains what is wrong instead of saving', () => {
    expect(brandFromDraft({ accentColor: 'blue', captionStyle: 'OUTLINE', endCard: '' })).toEqual({
      error: 'Use a colour like #FFD400',
    });
    expect(
      brandFromDraft({ accentColor: '#FFFFFF', captionStyle: 'OUTLINE', endCard: 'x'.repeat(61) }),
    ).toEqual({ error: 'Too long (at most 60 characters)' });
  });
});
