import { describe, expect, it } from 'vitest';
import { checkScriptTraceability, type TraceClaim, type TraceScene } from './traceability.js';

const claims: TraceClaim[] = [
  {
    id: 'c1',
    text: 'Cats purr at frequencies between 25 and 150 hertz.',
    status: 'VERIFIED',
    removed: false,
  },
  { id: 'c2', text: 'Cats can see in complete darkness.', status: 'UNVERIFIED', removed: false },
  { id: 'c3', text: 'Purring uses the laryngeal muscles.', status: 'VERIFIED', removed: true },
];
const scene = (over: Partial<TraceScene>): TraceScene => ({
  narration: claims[0]!.text,
  onScreenText: '',
  factual: true,
  claimIds: ['c1'],
  ...over,
});
const codes = (s: TraceScene[], compareWording = true) =>
  checkScriptTraceability(s, claims, { compareWording }).map((i) => i.code);

describe('checkScriptTraceability (P07-QA-01)', () => {
  it('passes a faithful factual scene, including simplified wording', () => {
    expect(codes([scene({})])).toEqual([]);
    expect(
      codes([scene({ narration: 'Cats purr at between 25 and 150 hertz frequencies!' })]),
    ).toEqual([]);
  });

  it('catches edits that drift from the claim or add numbers', () => {
    expect(codes([scene({ narration: 'Dogs bark loudly at night.' })])).toEqual([
      'NARRATION_DRIFT',
    ]);
    expect(
      codes([scene({ narration: 'Cats purr at frequencies between 25 and 300 hertz.' })]),
    ).toEqual(['UNSUPPORTED_NUMBER']);
  });

  it('rejects unverified, removed and unknown claims and unlinked facts', () => {
    expect(codes([scene({ claimIds: ['c2'], narration: claims[1]!.text })])).toEqual([
      'CLAIM_NOT_ALLOWED',
    ]);
    expect(codes([scene({ claimIds: ['c3'], narration: claims[2]!.text })])).toEqual([
      'CLAIM_NOT_ALLOWED',
    ]);
    expect(codes([scene({ claimIds: ['nope'] })])).toEqual([
      'CLAIM_NOT_ALLOWED',
      'UNSUPPORTED_NUMBER',
    ]);
    expect(codes([scene({ claimIds: [] })])).toEqual(['FACTUAL_WITHOUT_CLAIM']);
  });

  it('checks numbers but not wording for other languages, reading Devanagari digits', () => {
    const ne = scene({ narration: 'बिरालाहरू २५ देखि १५० हर्ट्जमा घुर्घुराउँछन्।' });
    expect(codes([ne], false)).toEqual([]);
    expect(codes([scene({ narration: 'बिरालाहरू ३०० हर्ट्जमा।' })], false)).toEqual([
      'UNSUPPORTED_NUMBER',
    ]);
  });

  it('warns about numbers in scenes not marked factual', () => {
    const r = checkScriptTraceability(
      [scene({ factual: false, claimIds: [], narration: 'In 2024 cats won.' })],
      claims,
      {
        compareWording: true,
      },
    );
    expect(r).toEqual([
      expect.objectContaining({ severity: 'warning', code: 'NUMBER_IN_NON_FACTUAL' }),
    ]);
  });

  it('ignores list labels like "Step 2:" but not ranks like "#1" or real numbers', () => {
    const plain = (narration: string) => scene({ factual: false, claimIds: [], narration });
    expect(codes([plain('Step 2: Shoulder shrugs')])).toEqual([]);
    expect(codes([plain('चरण २: काँध घुमाउनुहोस्')])).toEqual([]);
    expect(codes([plain('3. Rinse well')])).toEqual([]);
    expect(codes([plain('Step 2: hold it for 30 seconds')])).toEqual(['NUMBER_IN_NON_FACTUAL']);
    expect(codes([plain('The #1 bike in Nepal')])).toEqual(['NUMBER_IN_NON_FACTUAL']);
    expect(codes([plain('It costs 5. Then it costs more')])).toEqual(['NUMBER_IN_NON_FACTUAL']);
    expect(codes([scene({ narration: `Step 1: ${claims[0]!.text}` })])).toEqual([]);
  });
});

describe('checkScriptSafety', () => {
  it('flags disallowed topics and banned phrases as whole words', async () => {
    const { checkScriptSafety } = await import('./traceability.js');
    const rules = { disallowedTopics: ['gambling'], bannedPhrases: ['smash that like button'] };
    expect(checkScriptSafety(['A story about Gambling.'], rules)[0]?.code).toBe('DISALLOWED_TOPIC');
    expect(checkScriptSafety(['Please SMASH that like button!'], rules)[0]?.code).toBe(
      'BANNED_PHRASE',
    );
    expect(checkScriptSafety(['A tale of gamblingly odd cats'], rules)).toEqual([]);
  });
});
