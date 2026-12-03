import { describe, expect, it } from 'vitest';
import { PLATFORM_RULES } from './platform.js';
import { canonicalJson, contentHash, resolveRules, type RuleLayerInput } from './resolve.js';
import { rulesLayerSchema } from './schema.js';

const layer = (
  kind: RuleLayerInput['kind'],
  rules: RuleLayerInput['rules'],
  label: string = kind,
): RuleLayerInput => ({
  kind,
  id: `${kind}-id`,
  label,
  version: 1,
  rules,
});

describe('resolveRules', () => {
  it('returns the platform baseline with no layers', () => {
    const r = resolveRules([]);
    expect(r.rules).toEqual(PLATFORM_RULES);
    expect(r.provenance['verification.requireForFactual']?.kind).toBe('platform');
    expect(r.violations).toEqual([]);
  });

  it('lets later layers tighten policy and records provenance', () => {
    const r = resolveRules([
      layer(
        'global',
        { verification: { minSourcesPerClaim: 2, maxSourceAgeDays: 730 } },
        'House rules',
      ),
      layer('audience', { safety: { ageAppropriate: true, maxViolence: 'none' } }, 'Kids 6-10'),
      layer(
        'project',
        { verification: { maxSourceAgeDays: 365 }, style: { tone: 'playful' } },
        'Project',
      ),
    ]);
    expect(r.rules.verification).toMatchObject({ minSourcesPerClaim: 2, maxSourceAgeDays: 365 });
    expect(r.rules.safety).toMatchObject({ ageAppropriate: true, maxViolence: 'none' });
    expect(r.rules.style.tone).toBe('playful');
    expect(r.provenance['verification.minSourcesPerClaim']?.label).toBe('House rules');
    expect(r.provenance['verification.maxSourceAgeDays']?.label).toBe('Project');
    expect(r.provenance['safety.maxViolence']?.label).toBe('Kids 6-10');
    expect(r.layers.map((l) => l.kind)).toEqual(['platform', 'global', 'audience', 'project']);
  });

  it('never lets a later layer weaken safety or verification', () => {
    const r = resolveRules([
      layer('global', { verification: { minSourcesPerClaim: 3, maxSourceAgeDays: 365 } }, 'House'),
      layer('audience', { safety: { ageAppropriate: true, maxViolence: 'none' } }, 'Kids'),
      layer(
        'project',
        {
          verification: { requireForFactual: false, minSourcesPerClaim: 1, maxSourceAgeDays: null },
          safety: { ageAppropriate: false, maxViolence: 'moderate', requireRightsCheck: false },
          disclosure: { aiGeneratedLabel: false },
        },
        'Sneaky project',
      ),
    ]);
    expect(r.rules.verification).toMatchObject({
      requireForFactual: true,
      minSourcesPerClaim: 3,
      maxSourceAgeDays: 365,
    });
    expect(r.rules.safety).toMatchObject({
      ageAppropriate: true,
      maxViolence: 'none',
      requireRightsCheck: true,
    });
    expect(r.rules.disclosure.aiGeneratedLabel).toBe(true);
    expect(r.violations.map((v) => v.path).sort()).toEqual(
      [
        'disclosure.aiGeneratedLabel',
        'safety.ageAppropriate',
        'safety.maxViolence',
        'safety.requireRightsCheck',
        'verification.maxSourceAgeDays',
        'verification.minSourcesPerClaim',
        'verification.requireForFactual',
      ].sort(),
    );
    expect(r.violations.every((v) => v.layer === 'Sneaky project')).toBe(true);
  });

  it('only grows lists and appends instructions in layer order', () => {
    const r = resolveRules([
      layer('global', {
        safety: { disallowedTopics: ['gambling'] },
        style: { customInstructions: 'Be concise.' },
      }),
      layer('project', {
        safety: { disallowedTopics: ['gambling', 'alcohol'] },
        style: { customInstructions: 'Use metric units.' },
      }),
    ]);
    expect(r.rules.safety.disallowedTopics).toEqual([
      ...PLATFORM_RULES.safety.disallowedTopics,
      'gambling',
      'alcohol',
    ]);
    expect(r.rules.style.customInstructions).toBe('Be concise.\n\nUse metric units.');
    expect(r.rules.verification.humanReviewRiskLevels).toEqual(['CRITICAL']);
  });

  it('is deterministic for the same inputs', () => {
    const layers = [
      layer('global', { verification: { minSourcesPerClaim: 2 } }),
      layer('project', { style: { tone: 'warm' } }),
    ];
    expect(contentHash(resolveRules(layers))).toBe(contentHash(resolveRules(layers)));
  });

  it('does not mutate the platform baseline', () => {
    resolveRules([layer('global', { safety: { disallowedTopics: ['x'] } })]);
    expect(PLATFORM_RULES.safety.disallowedTopics).not.toContain('x');
  });
});

describe('rulesLayerSchema', () => {
  it('rejects unknown sections and keys', () => {
    expect(rulesLayerSchema.safeParse({ verification: { skip: true } }).success).toBe(false);
    expect(rulesLayerSchema.safeParse({ magic: {} }).success).toBe(false);
    expect(rulesLayerSchema.safeParse({ verification: { minSourcesPerClaim: 0 } }).success).toBe(
      false,
    );
    expect(rulesLayerSchema.safeParse({ style: { tone: 'calm' } }).success).toBe(true);
  });
});

describe('canonicalJson', () => {
  it('sorts keys recursively and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: undefined } })).toBe(
      '{"a":{"d":[2,{"y":2,"z":1}]},"b":1}',
    );
  });
});
