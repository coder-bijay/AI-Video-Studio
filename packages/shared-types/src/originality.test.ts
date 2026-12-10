import { describe, expect, it } from 'vitest';
import {
  findProtectedNames,
  KIDS_IMAGE_STYLE,
  ORIGINALITY_SUFFIX,
  originalImagePrompt,
  stripProtectedNames,
} from './originality.js';

describe('originality guard', () => {
  it('replaces characters owned by others with an original character', () => {
    expect(stripProtectedNames('Peppa Pig jumping in muddy puddles')).toBe(
      'original character jumping in muddy puddles',
    );
    expect(stripProtectedNames('a cute Spider-Man and Mickey Mouse dancing')).toBe(
      'a cute original character and original character dancing',
    );
    expect(stripProtectedNames("Bluey's family at the beach")).toBe(
      'original character family at the beach',
    );
  });

  it('drops studio and channel looks', () => {
    expect(stripProtectedNames('a bunny in the style of Pixar, sunny meadow')).toBe(
      'a bunny, sunny meadow',
    );
    expect(stripProtectedNames('Disney-style castle at night')).toBe('castle at night');
    expect(stripProtectedNames('Cocomelon look, kids singing')).toBe('kids singing');
  });

  it('leaves ordinary words alone', () => {
    const plain =
      'a goofy smile under soft illumination, children marvel at a big bird and a peppermint';
    expect(stripProtectedNames(plain)).toBe(plain);
    expect(findProtectedNames(plain)).toEqual([]);
  });

  it('finds the names as written', () => {
    expect(findProtectedNames('My mascot is Elsa, drawn like Studio Ghibli')).toEqual([
      'Elsa',
      'Studio Ghibli',
    ]);
  });

  it('builds a prompt with the style and the originality rule', () => {
    const p = originalImagePrompt('Pikachu waving hello', KIDS_IMAGE_STYLE);
    expect(p.startsWith(KIDS_IMAGE_STYLE)).toBe(true);
    expect(p).toContain('original character waving hello');
    expect(p.endsWith(ORIGINALITY_SUFFIX)).toBe(true);
    expect(p).not.toMatch(/pikachu/i);
    expect(originalImagePrompt('a red kite', 'in the style of Pixar')).toBe(
      `a red kite. ${ORIGINALITY_SUFFIX}`,
    );
  });
});
