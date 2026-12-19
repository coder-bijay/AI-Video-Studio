import {
  checkOriginality,
  type OriginalityIssue,
  type OriginalityReference,
} from './originality.js';
import type { ClaimStatus } from '@uvs/shared-types';
import { coverage, numbersIn } from './text.js';

export interface TraceScene {
  narration: string;
  onScreenText: string;
  factual: boolean;
  claimIds: string[];
}

export interface TraceClaim {
  id: string;
  text: string;
  status: ClaimStatus;
  removed: boolean;
}

export interface TraceIssue {
  severity: 'error' | 'warning';
  code:
    | 'CLAIM_NOT_ALLOWED'
    | 'FACTUAL_WITHOUT_CLAIM'
    | 'NARRATION_DRIFT'
    | 'UNSUPPORTED_NUMBER'
    | 'NUMBER_IN_NON_FACTUAL';
  scene: number;
  message: string;
  claimId?: string;
}

const DEVANAGARI = '०१२३४५६७८९';
const asciiDigits = (s: string) => s.replace(/[०-९]/g, (d) => String(DEVANAGARI.indexOf(d)));
const ALLOWED: ReadonlySet<ClaimStatus> = new Set(['VERIFIED', 'NOT_APPLICABLE']);
const DRIFT_MIN = 0.5;
/**
 * List labels such as "Step 2:" or a leading "2." count items; they are not facts to check.
 * "#1" or "No. 1" are left alone: those usually are claims.
 */
const ORDINAL = /(^|\s)(?:step|part|tip|चरण)\s*\d{1,2}\s*[:.)-]?|^\s*\d{1,2}[.)](?=\s)/giu;
const withoutOrdinals = (s: string) => s.replace(ORDINAL, '$1');

/**
 * Factual traceability of a script (P07-BE-04, P07-QA-01). Every factual scene must cite claims
 * that may still be asserted, may not introduce numbers its claims don't contain, and (when the
 * script is in the claims' language) must still say what its claims say.
 */
export function checkScriptTraceability(
  scenes: TraceScene[],
  claims: TraceClaim[],
  opts: { compareWording: boolean },
): TraceIssue[] {
  const byId = new Map(claims.map((c) => [c.id, c]));
  const issues: TraceIssue[] = [];
  scenes.forEach((s, i) => {
    const n = `Scene ${String(i + 1)}`;
    const text = withoutOrdinals(asciiDigits(`${s.narration} ${s.onScreenText}`));
    if (!s.factual) {
      if (numbersIn(text).length)
        issues.push({
          severity: 'warning',
          code: 'NUMBER_IN_NON_FACTUAL',
          scene: i,
          message: `${n} has a number but is not marked factual; link it to a claim if it states a fact`,
        });
      return;
    }
    if (!s.claimIds.length) {
      issues.push({
        severity: 'error',
        code: 'FACTUAL_WITHOUT_CLAIM',
        scene: i,
        message: `${n} states facts without a verified claim`,
      });
      return;
    }
    const linked: TraceClaim[] = [];
    for (const id of s.claimIds) {
      const c = byId.get(id);
      if (!c || c.removed || !ALLOWED.has(c.status)) {
        issues.push({
          severity: 'error',
          code: 'CLAIM_NOT_ALLOWED',
          scene: i,
          claimId: id,
          message: c
            ? `${n} cites a claim that is ${c.removed ? 'removed' : c.status.toLowerCase().replace(/_/g, ' ')}`
            : `${n} cites a claim that is not in the verification snapshot`,
        });
        continue;
      }
      linked.push(c);
      if (opts.compareWording && coverage(c.text, s.narration) < DRIFT_MIN)
        issues.push({
          severity: 'error',
          code: 'NARRATION_DRIFT',
          scene: i,
          claimId: id,
          message: `${n} no longer says what its claim says: “${c.text}”`,
        });
    }
    const allowedNumbers = new Set(linked.flatMap((c) => numbersIn(asciiDigits(c.text))));
    const unsupported = [...new Set(numbersIn(text).filter((x) => !allowedNumbers.has(x)))];
    if (unsupported.length)
      issues.push({
        severity: 'error',
        code: 'UNSUPPORTED_NUMBER',
        scene: i,
        message: `${n} mentions ${unsupported.join(', ')}, which its claims don't support`,
      });
  });
  return issues;
}

export interface SafetyIssue {
  severity: 'error';
  code: 'DISALLOWED_TOPIC' | 'BANNED_PHRASE';
  message: string;
}

const containsPhrase = (text: string, phrase: string) =>
  new RegExp(
    `(^|[^\\p{L}\\p{N}])${phrase.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`,
    'iu',
  ).test(text);

/**
 * Rules-based safety check over the script text (PRD §5.4: fiction skips sourcing but not this).
 * Uses the resolved disallowed topics and banned phrases; matching is whole-word, case-insensitive.
 */
export function checkScriptSafety(
  texts: string[],
  rules: { disallowedTopics: readonly string[]; bannedPhrases: readonly string[] },
): SafetyIssue[] {
  const all = texts.join('\n');
  const issues: SafetyIssue[] = [];
  for (const t of rules.disallowedTopics)
    if (t.trim() && containsPhrase(all, t))
      issues.push({
        severity: 'error',
        code: 'DISALLOWED_TOPIC',
        message: `Mentions a disallowed topic: “${t}”`,
      });
  for (const p of rules.bannedPhrases)
    if (p.trim() && containsPhrase(all, p))
      issues.push({
        severity: 'error',
        code: 'BANNED_PHRASE',
        message: `Uses a banned phrase: “${p}”`,
      });
  return issues;
}

export interface CheckableScript {
  title: string;
  hook: string;
  intro: string;
  keyPoints: string[];
  learningGoals?: string[];
  scenes: TraceScene[];
  cta: string;
  ending: string;
  metadata: { title: string; description: string; caption: string; thumbnailText: string };
}

export type ScriptIssue = TraceIssue | SafetyIssue | OriginalityIssue;

/** Every check a stored script version goes through; error-level issues block production. */
export function scriptIssues(
  s: CheckableScript,
  opts: {
    claims: TraceClaim[];
    compareWording: boolean;
    factualPath: boolean;
    /**
     * false: fact-checking is off for this video, so facts are not traced to claims (the AI wrote
     * them under careful-fact rules). Safety and originality checks still run.
     */
    factCheck?: boolean;
    rules: { disallowedTopics: readonly string[]; bannedPhrases: readonly string[] };
    /** Texts the script must not copy (source excerpts). */
    references?: readonly OriginalityReference[];
  },
): ScriptIssue[] {
  const texts = [
    s.title,
    s.hook,
    s.intro,
    ...s.keyPoints,
    ...(s.learningGoals ?? []),
    ...s.scenes.flatMap((x) => [x.narration, x.onScreenText]),
    s.cta,
    s.ending,
    s.metadata.title,
    s.metadata.description,
    s.metadata.caption,
    s.metadata.thumbnailText,
  ];
  // On the fictional path no claims exist, so any scene marked factual is an error by design.
  return [
    ...(opts.factCheck === false
      ? []
      : checkScriptTraceability(s.scenes, opts.factualPath ? opts.claims : [], {
          compareWording: opts.compareWording,
        })),
    ...checkScriptSafety(texts, opts.rules),
    ...checkOriginality(s.scenes, opts.references ?? [], {
      claimText: new Map(
        (opts.factualPath ? opts.claims : []).filter((c) => !c.removed).map((c) => [c.id, c.text]),
      ),
    }),
  ];
}

export const hasBlockingIssue = (issues: ScriptIssue[]) =>
  issues.some((i) => i.severity === 'error');
