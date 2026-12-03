import { describe, expect, it } from 'vitest';
import { buildObjectKey, sha256 } from './index.js';

describe('storage helpers', () => {
  it('hashes deterministically', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('builds owner-scoped keys', () => {
    const key = buildObjectKey({ ownerId: 'o1', projectId: 'p1', kind: 'image', extension: 'PNG' });
    expect(key).toMatch(/^owners\/o1\/projects\/p1\/image\/[0-9a-f-]{36}\.png$/);
  });
  it('rejects path traversal', () => {
    expect(() => buildObjectKey({ ownerId: '../x', kind: 'image' })).toThrow();
  });
});
