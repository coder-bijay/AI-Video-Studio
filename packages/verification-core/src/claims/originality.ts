/**
 * Originality check (PRD §19: "originality and rights checks"). A script must be written in its own
 * words: it may state facts from sources, but must not copy their text. We look for long runs of
 * identical words between each scene and each reference text (source excerpts).
 *
 * - A run of at least `warnWords` words (default 12) is a warning: likely a lifted sentence.
 * - A run of at least `blockWords` words (default 30) is an error: substantial copying blocks production
 *   until the person rewrites it.
 * Short quotes, names and common phrases stay well below these lengths.
 */

export interface OriginalityReference {
  /** Shown to the person, e.g. the source title or site. */
  label: string;
  text: string;
}

export interface OriginalityIssue {
  severity: 'error' | 'warning';
  code: 'COPIED_TEXT';
  scene: number;
  message: string;
  /** Number of consecutive words shared with the reference. */
  words: number;
  reference: string;
}

/** Lower-case words of any script (Latin, Devanagari, ...), punctuation ignored. */
export const words = (text: string): string[] =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter(Boolean);

/** Longest run of consecutive words that `a` and `b` share (dynamic programming, O(|a|·|b|)). */
export function longestSharedRun(a: readonly string[], b: readonly string[]): number {
  if (!a.length || !b.length) return 0;
  let prev = new Uint16Array(b.length + 1);
  let cur = new Uint16Array(b.length + 1);
  let best = 0;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const v = a[i - 1] === b[j - 1] ? Math.min((prev[j - 1] ?? 0) + 1, 65535) : 0;
      cur[j] = v;
      if (v > best) best = v;
    }
    [prev, cur] = [cur, prev];
    cur.fill(0);
  }
  return best;
}

// Bound the work: a reference is cut to this many words (excerpts are short anyway).
const MAX_REFERENCE_WORDS = 5000;

/**
 * Replaces the words a text shares with an allowed text (runs of 4+ words) by unique markers, so they
 * break any run. Used for verified claim wording, which factual scenes are meant to follow closely.
 */
export function maskAllowed(w: readonly string[], allowed: readonly string[][], min = 4): string[] {
  const out = [...w];
  for (const a of allowed) {
    if (!a.length) continue;
    let prev = new Uint16Array(a.length + 1);
    let cur = new Uint16Array(a.length + 1);
    for (let i = 1; i <= w.length; i++) {
      for (let j = 1; j <= a.length; j++) {
        const v = w[i - 1] === a[j - 1] ? Math.min((prev[j - 1] ?? 0) + 1, 65535) : 0;
        cur[j] = v;
        if (v >= min) for (let k = i - v; k < i; k++) out[k] = `\u0000${k}`;
      }
      [prev, cur] = [cur, prev];
      cur.fill(0);
    }
  }
  return out;
}

export function checkOriginality(
  scenes: readonly { narration: string; onScreenText: string; claimIds?: readonly string[] }[],
  references: readonly OriginalityReference[],
  opts: {
    warnWords?: number;
    blockWords?: number;
    /** Verified claim wording by claim id; a scene may repeat the claims it cites. */
    claimText?: ReadonlyMap<string, string>;
  } = {},
): OriginalityIssue[] {
  const warnWords = opts.warnWords ?? 12;
  const blockWords = Math.max(opts.blockWords ?? 30, warnWords);
  const refs = references
    .map((r) => ({ label: r.label, w: words(r.text).slice(0, MAX_REFERENCE_WORDS) }))
    .filter((r) => r.w.length >= warnWords);
  if (!refs.length) return [];
  const issues: OriginalityIssue[] = [];
  scenes.forEach((s, i) => {
    const allowed = (s.claimIds ?? []).map((id) => words(opts.claimText?.get(id) ?? ''));
    const w = maskAllowed(words(`${s.narration} ${s.onScreenText}`), allowed);
    if (w.length < warnWords) return;
    let worst: { n: number; label: string } | null = null;
    for (const r of refs) {
      const n = longestSharedRun(w, r.w);
      if (n >= warnWords && (!worst || n > worst.n)) worst = { n, label: r.label };
    }
    if (!worst) return;
    const error = worst.n >= blockWords;
    issues.push({
      severity: error ? 'error' : 'warning',
      code: 'COPIED_TEXT',
      scene: i,
      words: worst.n,
      reference: worst.label,
      message: `Scene ${i + 1} repeats ${worst.n} words in a row from “${worst.label}”. ${
        error ? 'Rewrite it in your own words before production.' : 'Consider rewording it.'
      }`,
    });
  });
  return issues;
}

/** References from a research report's sources: each source's excerpts, labelled by title or site. */
export const referencesFromSources = (
  sources: readonly { title: string | null; site: string; excerpts: readonly string[] }[],
): OriginalityReference[] =>
  sources
    .filter((s) => s.excerpts.length)
    .map((s) => ({ label: s.title?.trim() || s.site, text: s.excerpts.join('\n') }));
