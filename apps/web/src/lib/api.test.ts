import { describe, expect, it } from 'vitest';
import { safeNextPath } from './api';

describe('safeNextPath', () => {
  it('keeps same-site relative paths', () => {
    expect(safeNextPath('/projects?x=1')).toBe('/projects?x=1');
  });
  it('blocks open redirects', () => {
    for (const bad of [
      'https://evil.com',
      '//evil.com',
      '/\\evil.com',
      'javascript:alert(1)',
      '',
      null,
      undefined,
    ]) {
      expect(safeNextPath(bad)).toBe('/dashboard');
    }
  });
});
