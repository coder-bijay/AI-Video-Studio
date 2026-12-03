import { RISK_LEVELS } from '@uvs/shared-types';
import { VIOLENCE_LEVELS } from './schema.js';

/**
 * How a later layer may change each field.
 * - replace:       later layer wins (style only)
 * - append:        text from every layer is kept, in layer order
 * - union:         lists only grow
 * - stricterTrue:  once true, stays true
 * - higherWins:    numbers can only go up (more sources)
 * - lowerWins:     numbers can only go down; null = unlimited = weakest
 * - stricterEnum:  ordered enum, earlier in the order is stricter
 */
export type Strategy =
  | { kind: 'replace' }
  | { kind: 'append' }
  | { kind: 'union' }
  | { kind: 'stricterTrue' }
  | { kind: 'higherWins' }
  | { kind: 'lowerWins' }
  | { kind: 'stricterEnum'; order: readonly string[] };

export const STRATEGIES: Record<string, Record<string, Strategy>> = {
  safety: {
    ageAppropriate: { kind: 'stricterTrue' },
    maxViolence: { kind: 'stricterEnum', order: VIOLENCE_LEVELS },
    disallowedTopics: { kind: 'union' },
    requireOriginality: { kind: 'stricterTrue' },
    requireRightsCheck: { kind: 'stricterTrue' },
  },
  verification: {
    requireForFactual: { kind: 'stricterTrue' },
    minSourcesPerClaim: { kind: 'higherWins' },
    minIndependentSourcesHighRisk: { kind: 'higherWins' },
    maxSourceAgeDays: { kind: 'lowerWins' },
    humanReviewRiskLevels: { kind: 'union' },
  },
  disclosure: { aiGeneratedLabel: { kind: 'stricterTrue' } },
  style: {
    tone: { kind: 'replace' },
    readingLevel: { kind: 'replace' },
    callToAction: { kind: 'replace' },
    bannedPhrases: { kind: 'union' },
    customInstructions: { kind: 'append' },
  },
};

/** Fields users can change freely; everything else can only be tightened. */
export const isPolicyField = (section: string, key: string) => {
  const s = STRATEGIES[section]?.[key];
  return !!s && s.kind !== 'replace' && s.kind !== 'append';
};

export const RISK_ORDER = RISK_LEVELS;
