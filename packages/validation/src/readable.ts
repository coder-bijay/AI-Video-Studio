import type { z } from 'zod';

/** Names people see for fields whose code name would not read well. */
const LABELS: Record<string, string> = {
  prompt: 'The idea',
  targetDurationSec: 'The length',
  durationSec: 'The scene length',
  onScreenText: 'The headline',
  narration: 'The narration',
  content: 'The message',
  safetyConfirmed: 'The safety confirmation',
  logoAssetId: 'The logo',
};

const label = (path: readonly PropertyKey[]): string => {
  const last = [...path].reverse().find((p) => typeof p === 'string');
  if (!last) return 'This';
  const known = LABELS[last];
  if (known) return known;
  const words = last
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase();
  return `The ${words}`;
};

const n = (v: unknown) => (typeof v === 'bigint' ? Number(v) : (v as number)).toLocaleString('en');

/** One validation problem in plain words, e.g. "The idea is too long (at most 20,000 characters)." */
export function readableIssue(issue: z.core.$ZodIssue): string {
  const what = label(issue.path);
  switch (issue.code) {
    case 'too_big':
      if (issue.origin === 'string') return `${what} is too long (at most ${n(issue.maximum)} characters).`;
      if (issue.origin === 'array' || issue.origin === 'set') return `${what} has too many items (at most ${n(issue.maximum)}).`;
      return `${what} must be at most ${n(issue.maximum)}.`;
    case 'too_small':
      if (issue.origin === 'string')
        return Number(issue.minimum) <= 1 ? `${what} is required.` : `${what} is too short (at least ${n(issue.minimum)} characters).`;
      if (issue.origin === 'array' || issue.origin === 'set')
        return `${what} must have at least ${n(issue.minimum)} item${Number(issue.minimum) === 1 ? '' : 's'}.`;
      return `${what} must be at least ${n(issue.minimum)}.`;
    case 'invalid_type':
      return `${what} is missing or not valid.`;
    case 'invalid_value':
      return `${what} is not one of the allowed choices.`;
    case 'unrecognized_keys':
      return `Unknown field${issue.keys.length === 1 ? '' : 's'}: ${issue.keys.join(', ')}.`;
    default:
      // Refinements carry messages written for people; anything else falls back to Zod's own.
      return issue.message.endsWith('.') ? issue.message : `${issue.message}.`;
  }
}

/** The first few problems as one sentence block, for an error response's `message`. */
export function readableIssues(error: z.ZodError, max = 3): string {
  const lines = [...new Set(error.issues.map(readableIssue))];
  return lines.slice(0, max).join(' ') + (lines.length > max ? ` (and ${lines.length - max} more)` : '');
}
