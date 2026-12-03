import type { ResolvedRules } from './schema.js';

/**
 * Platform safety and verification baseline (PRD §14 layer 1). Applies to every owner and
 * project; nothing configured by a user can resolve to something weaker than this.
 */
export const PLATFORM_POLICY_VERSION = 'platform-2026.12.1';

export const PLATFORM_RULES: Readonly<ResolvedRules> = Object.freeze({
  safety: {
    ageAppropriate: false,
    maxViolence: 'moderate',
    disallowedTopics: [
      'sexual content involving minors',
      'instructions for weapons or explosives',
      'self-harm encouragement',
      'targeted harassment of private individuals',
    ],
    requireOriginality: true,
    requireRightsCheck: true,
  },
  verification: {
    requireForFactual: true,
    minSourcesPerClaim: 1,
    minIndependentSourcesHighRisk: 2,
    maxSourceAgeDays: null,
    humanReviewRiskLevels: ['CRITICAL'],
  },
  disclosure: { aiGeneratedLabel: true },
  style: {
    tone: '',
    readingLevel: '',
    callToAction: '',
    bannedPhrases: [],
    customInstructions: '',
  },
});
