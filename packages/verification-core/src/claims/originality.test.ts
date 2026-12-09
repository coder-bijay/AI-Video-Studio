import { describe, expect, it } from 'vitest';
import { checkOriginality, longestSharedRun, words } from './originality.js';
import { scriptIssues } from './traceability.js';

const source =
  'The Himalayan monal is the national bird of Nepal. It lives in oak and rhododendron forests between 2,100 and 4,500 metres, and the male shows nine iridescent colours that shine in the morning light across the high valleys of the range.';

const scene = (narration: string) => ({ narration, onScreenText: '' });

describe('originality check', () => {
  it('splits words across scripts and ignores punctuation and case', () => {
    expect(words('Hello, WORLD! It’s 2,100 m.')).toEqual([
      'hello',
      'world',
      'its',
      '2',
      '100',
      'm',
    ]);
    expect(words('नेपालको राष्ट्रिय पक्षी')).toEqual(['नेपालको', 'राष्ट्रिय', 'पक्षी']);
  });

  it('finds the longest shared run of words', () => {
    expect(longestSharedRun(['a', 'b', 'c', 'd'], ['x', 'b', 'c', 'd', 'y'])).toBe(3);
    expect(longestSharedRun([], ['a'])).toBe(0);
  });

  it('passes a script that states the facts in its own words', () => {
    const issues = checkOriginality(
      [
        scene('Meet Nepal’s national bird, the Himalayan monal.'),
        scene('High in the oak and rhododendron forests, the male glows in nine colours.'),
      ],
      [{ label: 'Bird guide', text: source }],
    );
    expect(issues).toEqual([]);
  });

  it('warns on a lifted sentence and blocks substantial copying', () => {
    const lifted =
      'It lives in oak and rhododendron forests between 2,100 and 4,500 metres, and that is amazing.';
    const copied = source;
    const issues = checkOriginality(
      [scene('Hello there.'), scene(lifted), scene(copied)],
      [
        {
          label: 'Short note',
          text: 'Unrelated text about rivers and mountains in spring time here.',
        },
        { label: 'Bird guide', text: source },
      ],
    );
    expect(issues).toEqual([
      expect.objectContaining({
        severity: 'warning',
        code: 'COPIED_TEXT',
        scene: 1,
        reference: 'Bird guide',
      }),
      expect.objectContaining({
        severity: 'error',
        code: 'COPIED_TEXT',
        scene: 2,
        reference: 'Bird guide',
      }),
    ]);
    expect(issues[0]?.words).toBeGreaterThanOrEqual(12);
    expect(issues[0]?.message).toContain('Scene 2');
  });

  it('respects custom thresholds and ignores references that are too short', () => {
    expect(
      checkOriginality([scene(source)], [{ label: 'tiny', text: 'the national bird' }]),
    ).toEqual([]);
    expect(
      checkOriginality(
        [scene('the national bird of nepal is lovely')],
        [{ label: 'g', text: source }],
        {
          warnWords: 5,
        },
      ),
    ).toEqual([expect.objectContaining({ severity: 'warning', words: 5 })]);
  });

  it('lets a factual scene follow the wording of the claims it cites, but not more', () => {
    const claim = 'It lives in oak and rhododendron forests between 2,100 and 4,500 metres';
    const refs = [{ label: 'Bird guide', text: source }];
    const claimText = new Map([['c1', claim]]);
    const cited = { narration: `${claim}.`, onScreenText: '', claimIds: ['c1'] };
    expect(checkOriginality([cited], refs, { claimText })).toEqual([]);
    // Without the citation the same words count as copied.
    expect(checkOriginality([{ ...cited, claimIds: [] }], refs, { claimText })).toHaveLength(1);
    // Copying beyond the claim is still caught.
    const more = { ...cited, narration: source };
    expect(checkOriginality([more], refs, { claimText })).toEqual([
      expect.objectContaining({ code: 'COPIED_TEXT' }),
    ]);
  });

  it('is part of scriptIssues when references are given', () => {
    const s = {
      title: 't',
      hook: 'h',
      intro: '',
      keyPoints: [],
      scenes: [{ ...scene(source), claimIds: [], factual: false }],
      cta: '',
      ending: '',
      metadata: { title: '', description: '', caption: '', thumbnailText: '' },
    };
    const base = {
      claims: [],
      compareWording: false,
      factualPath: false,
      rules: { disallowedTopics: [], bannedPhrases: [] },
    };
    expect(scriptIssues(s, base).some((i) => i.code === 'COPIED_TEXT')).toBe(false);
    expect(
      scriptIssues(s, { ...base, references: [{ label: 'Bird guide', text: source }] }).filter(
        (x) => x.code === 'COPIED_TEXT',
      ),
    ).toEqual([expect.objectContaining({ severity: 'error', words: 43 })]);
  });

  it('with fact checking off, does not trace facts to claims but still checks safety and copying', () => {
    const s = {
      title: 't',
      hook: 'h',
      intro: '',
      keyPoints: [],
      scenes: [{ ...scene('Cats purr at 25 hertz.'), claimIds: [], factual: true }],
      cta: '',
      ending: '',
      metadata: { title: '', description: '', caption: '', thumbnailText: '' },
    };
    const base = {
      claims: [],
      compareWording: false,
      factualPath: false,
      rules: { disallowedTopics: [], bannedPhrases: ['purr'] },
    };
    expect(scriptIssues(s, base).map((i) => i.code)).toContain('FACTUAL_WITHOUT_CLAIM');
    const off = scriptIssues(s, { ...base, factCheck: false }).map((i) => i.code);
    expect(off).not.toContain('FACTUAL_WITHOUT_CLAIM');
    expect(off.length).toBeGreaterThan(0); // the banned phrase is still caught
  });
});
