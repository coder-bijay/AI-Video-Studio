import { describe, expect, it } from 'vitest';
import { cleanGoals, goalsFromText } from './goals';

describe('learning goals box', () => {
  it('keeps what is typed, within the script limits', () => {
    expect(goalsFromText('Know why\n')).toEqual(['Know why', '']);
    expect(goalsFromText('a\nb\nc\nd\ne\nf\ng')).toHaveLength(6);
    expect(goalsFromText('x'.repeat(300))[0]).toHaveLength(200);
  });

  it('saves only real goals', () => {
    expect(cleanGoals({ learningGoals: goalsFromText(' Know why \n\n  ') })).toEqual(['Know why']);
    expect(cleanGoals({ learningGoals: goalsFromText('') })).toEqual([]);
  });
});
