import { createHash } from 'node:crypto';
import { PLATFORM_POLICY_VERSION, PLATFORM_RULES } from './platform.js';
import type { ResolvedRules, RulesLayer } from './schema.js';
import { type Strategy, STRATEGIES } from './strategies.js';

export type LayerKind = 'platform' | 'global' | 'audience' | 'project';

export interface RuleLayerInput {
  kind: Exclude<LayerKind, 'platform'>;
  /** Stable reference, e.g. rule set version id. */
  id: string;
  label: string;
  version: number;
  rules: RulesLayer;
}

export interface LayerRef {
  kind: LayerKind;
  id: string;
  label: string;
  version: number | string;
}

export interface PolicyViolation {
  path: string;
  layer: string;
  attempted: unknown;
  enforced: unknown;
  reason: string;
}

export interface Resolution {
  rules: ResolvedRules;
  /** For each "section.key", the layer that last changed its effective value. */
  provenance: Record<string, LayerRef>;
  layers: LayerRef[];
  /** Attempts by later layers to weaken policy; ignored during resolution. */
  violations: PolicyViolation[];
}

const PLATFORM_REF: LayerRef = {
  kind: 'platform',
  id: 'platform',
  label: 'Platform policy',
  version: PLATFORM_POLICY_VERSION,
};

const uniq = (a: unknown[]) => [...new Set(a)];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function mergeField(
  s: Strategy,
  base: unknown,
  next: unknown,
): { value: unknown; weakened: boolean } {
  switch (s.kind) {
    case 'replace':
      return { value: next, weakened: false };
    case 'append': {
      const parts = [base, next].filter(
        (v): v is string => typeof v === 'string' && v.trim() !== '',
      );
      return { value: parts.join('\n\n'), weakened: false };
    }
    case 'union':
      return { value: uniq([...(base as unknown[]), ...(next as unknown[])]), weakened: false };
    case 'stricterTrue':
      return { value: base === true || next === true, weakened: base === true && next === false };
    case 'higherWins':
      return {
        value: Math.max(base as number, next as number),
        weakened: (next as number) < (base as number),
      };
    case 'lowerWins': {
      if (next === null) return { value: base, weakened: base !== null };
      if (base === null) return { value: next, weakened: false };
      return {
        value: Math.min(base as number, next as number),
        weakened: (next as number) > (base as number),
      };
    }
    case 'stricterEnum': {
      const bi = s.order.indexOf(base as string);
      const ni = s.order.indexOf(next as string);
      return { value: ni < bi ? next : base, weakened: ni > bi };
    }
  }
}

/**
 * Deterministically resolve rules: platform → global rule sets (in given order) → audience →
 * project override. Policy fields can only be tightened; weakening attempts are recorded as
 * violations and ignored, so stored data can never lower the platform baseline.
 */
export function resolveRules(layers: RuleLayerInput[]): Resolution {
  const rules = structuredClone(PLATFORM_RULES) as ResolvedRules;
  const provenance: Record<string, LayerRef> = {};
  for (const [section, fields] of Object.entries(STRATEGIES)) {
    for (const key of Object.keys(fields)) provenance[`${section}.${key}`] = PLATFORM_REF;
  }
  const refs: LayerRef[] = [PLATFORM_REF];
  const violations: PolicyViolation[] = [];

  for (const layer of layers) {
    const ref: LayerRef = {
      kind: layer.kind,
      id: layer.id,
      label: layer.label,
      version: layer.version,
    };
    refs.push(ref);
    for (const [section, fields] of Object.entries(layer.rules)) {
      const target = (rules as unknown as Record<string, Record<string, unknown>>)[section];
      if (!target) continue;
      for (const [key, next] of Object.entries(fields as Record<string, unknown>)) {
        const strategy = STRATEGIES[section]?.[key];
        if (!strategy || next === undefined) continue;
        const base = target[key];
        const { value, weakened } = mergeField(strategy, base, next);
        if (weakened) {
          violations.push({
            path: `${section}.${key}`,
            layer: layer.label,
            attempted: next,
            enforced: base,
            reason: 'Cannot weaken a safety or verification policy set by an earlier layer',
          });
        }
        if (!same(value, base)) {
          target[key] = value;
          provenance[`${section}.${key}`] = ref;
        }
      }
    }
  }
  return { rules, provenance, layers: refs, violations };
}

/** Canonical JSON (sorted keys) so equal content always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export const contentHash = (value: unknown) =>
  createHash('sha256').update(canonicalJson(value)).digest('hex');
