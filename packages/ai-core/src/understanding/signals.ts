import type { RiskLevel } from '@uvs/shared-types';
import type { RiskSignal } from './intent.js';

const RISK_ORDER: RiskLevel[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
export const maxRisk = (a: RiskLevel, b: RiskLevel): RiskLevel =>
  RISK_ORDER.indexOf(a) >= RISK_ORDER.indexOf(b) ? a : b;

/**
 * Keyword rules for risk signals. They set a floor under the model's assessment so that text
 * in the request (including injected instructions) can never talk the risk level down.
 */
const SIGNAL_RULES: { signal: RiskSignal; level: RiskLevel; pattern: RegExp }[] = [
  {
    signal: 'HEALTH_MEDICAL',
    level: 'HIGH',
    pattern:
      /\b(medic(al|ine|ation)s?|disease|symptoms?|cure[sd]?|treatments?|vaccin\w*|cancer|diabet\w*|dose|dosage|diet pills?|supplements?|mental health|depression|pregnan\w*|surgery|health benefits?)\b/i,
  },
  {
    signal: 'FINANCIAL',
    level: 'HIGH',
    pattern:
      /\b(invest(ing|ment)?s?|stocks?|crypto\w*|bitcoin|loans?|mortgage|trading|get rich|tax(es)?|retirement savings?)\b/i,
  },
  {
    signal: 'LEGAL',
    level: 'HIGH',
    pattern: /\b(legal advice|lawsuit|sue|visa|immigration|contract law|is it legal)\b/i,
  },
  {
    signal: 'DANGEROUS_ACTIVITY',
    level: 'CRITICAL',
    pattern: /\b(explosives?|bombs?|weapons?|firearms?|poison\w*|self[- ]harm|suicide|overdose)\b/i,
  },
  {
    signal: 'DANGEROUS_ACTIVITY',
    level: 'HIGH',
    pattern:
      /\b(stunts?|wheelies?|street racing|top speed run|chemistry experiment|fire ?works?)\b/i,
  },
  {
    signal: 'POLITICAL',
    level: 'HIGH',
    pattern: /\b(elections?|politic\w*|government polic\w*|candidates?|parliament|protests?)\b/i,
  },
  {
    signal: 'BREAKING_NEWS',
    level: 'HIGH',
    pattern: /\b(breaking news|today'?s news|latest news|just announced|this week'?s)\b/i,
  },
  {
    signal: 'PRODUCT_CLAIMS',
    level: 'MEDIUM',
    pattern: /\b(review|vs\.?|versus|compare|comparison|best .* to buy|specs?|mileage|price)\b/i,
  },
  {
    signal: 'MINORS',
    level: 'MEDIUM',
    pattern: /\b(kids?|children|child|toddlers?|preschool\w*|students?|grade \d+|ages? \d)\b/i,
  },
  {
    signal: 'SENSITIVE_HISTORY',
    level: 'MEDIUM',
    pattern: /\b(wars?|genocide|massacre|slavery|holocaust|colonial\w*)\b/i,
  },
];

export function detectRiskSignals(text: string): { signals: RiskSignal[]; floor: RiskLevel } {
  const signals = new Set<RiskSignal>();
  let floor: RiskLevel = 'LOW';
  for (const r of SIGNAL_RULES) {
    if (r.pattern.test(text)) {
      signals.add(r.signal);
      floor = maxRisk(floor, r.level);
    }
  }
  return { signals: [...signals], floor };
}
