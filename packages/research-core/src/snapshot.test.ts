import { describe, expect, it } from 'vitest';
import { buildResearchSnapshot, type SnapshotSourceInput } from './snapshot.js';

const src = (id: string, over: Partial<SnapshotSourceInput> = {}): SnapshotSourceInput => ({
  id,
  url: `https://${id}.example.org/`,
  finalUrl: null,
  site: `${id}.example.org`,
  title: id,
  publisher: null,
  author: null,
  publishedAt: null,
  modifiedAt: null,
  retrievedAt: '2026-12-01T00:00:00.000Z',
  fingerprint: id.padEnd(64, '0'),
  contentHash: 'h',
  status: 'OK',
  excerpts: ['A quoted sentence.'],
  preferred: false,
  excluded: false,
  flagged: false,
  flagReason: null,
  ...over,
});
const plan = { minSources: 2, minIndependentSites: 2 };

describe('buildResearchSnapshot (P05-BE-06)', () => {
  it('leaves out excluded and evidence-free sources and counts thresholds', () => {
    const s = buildResearchSnapshot(plan, [
      src('a'),
      src('b'),
      src('c', { excluded: true }),
      src('d', { status: 'INACCESSIBLE', excerpts: [] }),
    ]);
    expect(s.sources.map((x) => x.id)).toEqual(['a', 'b']);
    expect(s.summary).toMatchObject({
      usable: 2,
      independentSites: 2,
      meetsPlan: true,
      excluded: 1,
    });
    expect(s.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keeps stale and flagged sources but does not count them', () => {
    const s = buildResearchSnapshot(plan, [
      src('a'),
      src('b', { status: 'STALE' }),
      src('c', { flagged: true, flagReason: 'Possibly outdated' }),
    ]);
    expect(s.sources).toHaveLength(3);
    expect(s.summary).toMatchObject({ usable: 1, meetsPlan: false, flagged: 1 });
    expect(s.summary.gaps).toHaveLength(2);
  });

  it('is deterministic regardless of input order', () => {
    const a = buildResearchSnapshot(plan, [src('a'), src('b')]);
    const b = buildResearchSnapshot(plan, [src('b'), src('a')]);
    expect(a.hash).toBe(b.hash);
  });
});
