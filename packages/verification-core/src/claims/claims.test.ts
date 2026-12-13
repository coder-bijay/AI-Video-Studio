import { describe, expect, it } from 'vitest';
import {
  type ClaimPolicy,
  decideClaimStatus,
  type EvidenceSource,
  evaluateClaim,
  matchEvidence,
} from './evaluate.js';
import { extractClaims } from './extract.js';
import { evaluateGate, type GateClaim } from './gate.js';
import { isTimeSensitive, normalizeClaim } from './text.js';

const src = (id: string, site: string, excerpts: string[], over: Partial<EvidenceSource> = {}) => ({
  id,
  site,
  status: 'OK' as const,
  flagged: false,
  excerpts,
  ...over,
});
const policy: ClaimPolicy = {
  minSourcesPerClaim: 1,
  minIndependentSourcesHighRisk: 2,
  humanReviewRiskLevels: ['CRITICAL'],
};
const factual = (text: string, riskLevel: 'LOW' | 'HIGH' | 'CRITICAL' = 'LOW') => ({
  text,
  type: 'FACTUAL' as const,
  riskLevel,
});

const wiki = src('w', 'wikipedia.org', [
  'Domestic cats purr at frequencies between 25 and 150 hertz.',
  'Purring is produced by the laryngeal muscles.',
]);
const museum = src('m', 'si.edu', ['Cats purr at frequencies between 25 and 150 hertz.']);

describe('matchEvidence (P06-BE-03)', () => {
  it('finds supporting sentences quoted verbatim', () => {
    const m = matchEvidence('Cats purr at frequencies between 25 and 150 hertz.', [wiki, museum]);
    expect(m.map((x) => x.stance)).toEqual(['SUPPORTS', 'SUPPORTS']);
    for (const x of m)
      expect([...wiki.excerpts, ...museum.excerpts].join(' ')).toContain(x.excerpt);
  });

  it('treats different numbers or negation as a contradiction', () => {
    expect(
      matchEvidence('Cats purr at frequencies between 5 and 10 hertz.', [museum])[0]?.stance,
    ).toBe('CONTRADICTS');
    expect(
      matchEvidence('Purring is not produced by the laryngeal muscles.', [wiki])[0]?.stance,
    ).toBe('CONTRADICTS');
  });

  it('needs every figure in the claim, even when a model number matches', () => {
    // "250" is in both; the power figure is not. Sharing one number must not count as support.
    const spec = src('k', 'ktm.com', ['2025 KTM 250 ADVENTURE – Power: 31 PS']);
    expect(matchEvidence("The KTM 250 Adventure's power is 31 PS.", [spec])[0]?.stance).toBe(
      'SUPPORTS',
    );
    expect(matchEvidence("The KTM 250 Adventure's power is 35 PS.", [spec])[0]?.stance).toBe(
      'CONTRADICTS',
    );
    // A close sentence without the claim's figure at all is context, not support.
    const prose = src('p', 'ktm.com', ['The KTM 250 Adventure has plenty of power.']);
    expect(matchEvidence("The KTM 250 Adventure's power is 31 PS.", [prose])[0]?.stance).not.toBe(
      'SUPPORTS',
    );
  });

  it('ignores sources without readable evidence', () => {
    expect(
      matchEvidence('Cats purr.', [src('x', 'x.org', ['Cats purr.'], { status: 'INACCESSIBLE' })]),
    ).toEqual([]);
  });
});

describe('decideClaimStatus (P06-BE-04, PRD §5.2)', () => {
  it('verifies a low-risk claim with one source', () => {
    expect(
      evaluateClaim(factual('Purring is produced by the laryngeal muscles.'), [wiki], policy)
        .status,
    ).toBe('VERIFIED');
  });

  it('needs independent sites for high-risk claims', () => {
    const c = factual('Cats purr at frequencies between 25 and 150 hertz.', 'HIGH');
    expect(evaluateClaim(c, [museum], policy).status).toBe('PARTIALLY_VERIFIED');
    expect(evaluateClaim(c, [museum, wiki], policy).status).toBe('VERIFIED');
  });

  it('sends policy risk levels to a human (P06-QA-04)', () => {
    const c = factual('Cats purr at frequencies between 25 and 150 hertz.', 'CRITICAL');
    expect(evaluateClaim(c, [museum, wiki], policy).status).toBe('NEEDS_HUMAN_REVIEW');
  });

  it('flags disputes, contradictions, staleness and missing evidence', () => {
    const conflicting = src('c', 'other.org', ['Cats purr at frequencies between 5 and 10 hertz.']);
    const c = factual('Cats purr at frequencies between 25 and 150 hertz.');
    expect(evaluateClaim(c, [museum, conflicting], policy).status).toBe('NEEDS_HUMAN_REVIEW');
    expect(evaluateClaim(c, [conflicting], policy).status).toBe('CONTRADICTED');
    expect(evaluateClaim(c, [{ ...museum, status: 'STALE' }], policy).status).toBe('OUTDATED');
    expect(evaluateClaim(factual('Lions roar at night.'), [wiki], policy).status).toBe(
      'UNVERIFIED',
    );
    expect(evaluateClaim(c, [{ ...museum, flagged: true }], policy).status).toBe(
      'NEEDS_HUMAN_REVIEW',
    );
  });

  it('never needs sources for creative elements (P06-QA-02)', () => {
    expect(
      decideClaimStatus(
        { text: 'Mittens the cat flew to the moon.', type: 'CREATIVE', riskLevel: 'LOW' },
        [],
        policy,
      ).status,
    ).toBe('NOT_APPLICABLE');
  });
});

describe('extractClaims (P06-BE-02)', () => {
  it('returns de-duplicated sentences that exist in the sources', () => {
    const claims = extractClaims('cat purring', [
      wiki,
      museum,
      src('q', 'q.org', ['Why do cats purr? Nobody knows for sure.']),
    ]);
    const all = [...wiki.excerpts, ...museum.excerpts];
    expect(claims.length).toBeGreaterThan(0);
    for (const c of claims) expect(all.some((e) => e.includes(c.text))).toBe(true);
    // The two near-identical frequency sentences become one corroborated claim, ranked first.
    expect(claims[0]?.sourceIds.sort()).toEqual(['m', 'w']);
    expect(claims.some((c) => c.text.endsWith('?'))).toBe(false);
  });

  it('skips flagged sources and marks time-sensitive claims', () => {
    expect(extractClaims('x', [{ ...wiki, flagged: true }])).toEqual([]);
    expect(isTimeSensitive('The 2026 model costs less.')).toBe(true);
    expect(isTimeSensitive('Cats have whiskers on their face.')).toBe(false);
  });

  it('normalises claims so meaning-changing edits are detected', () => {
    expect(normalizeClaim('Cats purr at 25 Hz.')).not.toBe(normalizeClaim('Cats purr at 50 Hz.'));
    expect(normalizeClaim('Cats purr.')).not.toBe(normalizeClaim('Cats do not purr.'));
    expect(normalizeClaim('Cats  purr.')).toBe(normalizeClaim('cats purr'));
  });
});

describe('evaluateGate (P06-BE-06, PRD §5.4)', () => {
  const claim = (over: Partial<GateClaim>): GateClaim => ({
    id: 'c1',
    text: 'Cats purr.',
    type: 'FACTUAL',
    status: 'VERIFIED',
    removed: false,
    mandatory: true,
    ...over,
  });

  it('allows only verified or not-applicable claims', () => {
    expect(evaluateGate({ contentType: 'FACTUAL', claims: [claim({})] }).allowed).toBe(true);
    const r = evaluateGate({
      contentType: 'FACTUAL',
      claims: [claim({}), claim({ id: 'c2', status: 'PARTIALLY_VERIFIED' })],
    });
    expect(r.allowed).toBe(false);
    expect(r.issues).toEqual([
      expect.objectContaining({ code: 'CLAIM_NOT_VERIFIED', claimId: 'c2' }),
    ]);
  });

  it('requires a decision for review claims and ignores removed ones', () => {
    expect(
      evaluateGate({ contentType: 'FACTUAL', claims: [claim({ status: 'NEEDS_HUMAN_REVIEW' })] })
        .issues[0]?.code,
    ).toBe('CLAIM_NEEDS_REVIEW');
    expect(
      evaluateGate({
        contentType: 'FACTUAL',
        claims: [claim({}), claim({ id: 'c2', status: 'CONTRADICTED', removed: true })],
      }).allowed,
    ).toBe(true);
  });

  it('blocks factual content without claims', () => {
    expect(evaluateGate({ contentType: 'FACTUAL', claims: [] }).issues[0]?.code).toBe('NO_CLAIMS');
  });

  it('verifies the factual part of mixed content (P06-QA-03)', () => {
    const r = evaluateGate({
      contentType: 'MIXED',
      claims: [
        claim({ type: 'CREATIVE', status: 'NOT_APPLICABLE' }),
        claim({ id: 'f', status: 'UNVERIFIED' }),
      ],
    });
    expect(r).toMatchObject({ allowed: false, path: 'FACTUAL' });
  });

  it('takes the fictional path without sourcing (P06-QA-02)', () => {
    expect(evaluateGate({ contentType: 'FICTIONAL', claims: [] })).toEqual({
      allowed: true,
      path: 'FICTIONAL',
      issues: [],
    });
  });
});

describe('inputs', () => {
  it('reads policy from a context snapshot, falling back to the platform rules', async () => {
    const { policyFromContext, sourcesFromSnapshot, claimsHash } = await import('./inputs.js');
    expect(policyFromContext({}).minSourcesPerClaim).toBeGreaterThanOrEqual(1);
    const ctx = {
      rules: {
        verification: {
          requireForFactual: true,
          minSourcesPerClaim: 2,
          minIndependentSourcesHighRisk: 3,
          maxSourceAgeDays: null,
          humanReviewRiskLevels: ['HIGH', 'CRITICAL'],
        },
      },
    };
    expect(policyFromContext(ctx)).toEqual({
      minSourcesPerClaim: 2,
      minIndependentSourcesHighRisk: 3,
      humanReviewRiskLevels: ['HIGH', 'CRITICAL'],
    });
    expect(sourcesFromSnapshot([wiki, { bad: true }])).toEqual([wiki]);
    const a = { id: 'a', revision: 1, status: 'VERIFIED', type: 'FACTUAL', removed: false };
    expect(claimsHash([a])).not.toBe(claimsHash([{ ...a, revision: 2 }]));
  });
});

describe('claims from the brief and opinion filter (live test, Dec 2026)', () => {
  it('turns product price and highlights into claims', async () => {
    const { claimsFromBrief } = await import('./extract.js');
    expect(
      claimsFromBrief({
        product: {
          name: 'Xpulse 210',
          brand: 'Hero',
          price: 'Rs 5,99,900',
          highlights: ['6-speed gearbox with slipper clutch', 'x'],
        },
      }),
    ).toEqual([
      'The Hero Xpulse 210 is priced at Rs 5,99,900.',
      'The Hero Xpulse 210 has 6-speed gearbox with slipper clutch.',
    ]);
    expect(claimsFromBrief({})).toEqual([]);
  });
  it('does not offer marketing sentences as claims', async () => {
    const { extractClaims } = await import('./extract.js');
    const out = extractClaims('Xpulse 210', [
      {
        id: 's1',
        url: 'https://a.example/x',
        site: 'a.example',
        status: 'OK',
        flagged: false,
        excerpts: [
          'These features make the Xpulse 210 one of the most feature-packed bikes in Nepal. The Xpulse 210 has a 13-litre fuel tank.',
        ],
      } as never,
    ]);
    expect(out.map((c) => c.text)).toEqual(['The Xpulse 210 has a 13-litre fuel tank.']);
  });
});
