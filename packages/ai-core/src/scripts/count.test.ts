import { describe, expect, it } from 'vitest';
import { requestedCount } from './count.js';

describe('requestedCount (P23-08)', () => {
  it('reads how many facts, tips or steps the prompt asks for', () => {
    expect(requestedCount('5 facts about cats')).toEqual({ count: 5, noun: 'facts' });
    expect(requestedCount('Give me seven surprising facts about Mars')).toEqual({
      count: 7,
      noun: 'facts',
    });
    expect(requestedCount('Top 10 Himalayan treks')).toEqual({ count: 10, noun: 'items' });
    expect(requestedCount('3 easy ways to save water')).toEqual({ count: 3, noun: 'ways' });
    expect(requestedCount('बिरालोका ५ वटा रोचक तथ्य')).toEqual({ count: 5, noun: 'तथ्य' });
    expect(requestedCount('पाँच उपाय')).toEqual({ count: 5, noun: 'उपाय' });
  });

  it('ignores numbers that are not a count of items', () => {
    expect(requestedCount('Why cats purr')).toBeNull();
    expect(requestedCount('A 60 second video about Kathmandu in 2026')).toBeNull();
    expect(requestedCount('1 fact')).toBeNull();
    expect(requestedCount('50 facts about everything')).toBeNull();
  });
});
