import { describe, expect, it } from 'vitest';
import { destinationSchema } from './publishing.js';

describe('destination hashtags', () => {
  it('accepts Nepali tags, whose vowel signs are combining marks', () => {
    const d = destinationSchema.parse({
      socialAccountId: '6f1c2c8e-8a4b-4c3e-9a51-2a1f3b4c5d6e',
      hashtags: ['#बिरालो', 'Kids'],
    });
    expect(d.hashtags).toEqual(['बिरालो', 'kids']);
  });
});
