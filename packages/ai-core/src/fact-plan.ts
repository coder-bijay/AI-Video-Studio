/**
 * Fact checking that follows what the person asked for: how many facts they want, the facts they
 * wrote themselves, and the subject every search must stay on ("jaguar" the cat, not the car).
 */

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
};
const FACT_NOUNS =
  'facts?|things|reasons|ways|tips|myths|secrets|truths|questions|lessons|signs|differences|benefits|examples|animals|places|inventions|records';

/** "5 surprising facts about owls" / "top ten reasons" / "three things" → 5 / 10 / 3; null when the prompt names no count. */
export function requestedFactCount(prompt: string): number | null {
  const text = prompt.toLowerCase().slice(0, 2000);
  const num = `(\\d{1,2}|${Object.keys(NUMBER_WORDS).join('|')})`;
  const m = new RegExp(`\\b${num}\\s+(?:[a-z-]+\\s+){0,3}?(?:${FACT_NOUNS})\\b`).exec(text) ?? new RegExp(`\\btop\\s+${num}\\b`).exec(text);
  if (!m) return null;
  const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : NUMBER_WORDS[m[1]!]!;
  return n >= 1 && n <= 30 ? n : null;
}

export interface FactBriefOptions {
  /** The request is the person's finished script: check what it says, nothing more. */
  ownScript?: boolean;
  /** Check only the key figures (specifications, prices, dates, records), at most KEY_FACT_LIMIT. */
  keyFactsOnly?: boolean;
}

/** The most claims a "key facts only" check makes. */
export const KEY_FACT_LIMIT = 8;

/** The extraction instructions for this request (what to look for and how many). */
export function factBrief(prompt: string, opts: FactBriefOptions = {}): string {
  const rules = [
    'Follow the request exactly: only facts about what it asks for, at the depth its audience needs.',
    'Each claim must stand on its own: name the subject instead of "it", "they" or "this", so it can be searched by itself.',
    'One checkable fact per claim (split "A and B" into two). Keep numbers, dates and names exactly as the request gives them.',
  ];
  if (opts.keyFactsOnly) {
    rules.push(
      `Check only the key figures the request states: specifications, measurements, prices, dates and records, worded as the request words them. ` +
        `Return at most ${KEY_FACT_LIMIT} claims, the most important first. Leave out descriptions, opinions, comparisons and general statements.`,
    );
  } else if (opts.ownScript) {
    rules.push(
      "The request is the person's own finished script. Extract every factual statement the script makes, in the script's own wording " +
        '(only pronouns replaced by the subject), and nothing the script does not say. Greetings, opinions and calls to action are not facts.',
    );
  } else {
    rules.push('Any fact the request itself states must be a claim of its own, worded as the request words it, so it is checked too.');
    const n = requestedFactCount(prompt);
    if (n) rules.push(`The request asks for ${n}. Return ${n + 2} factual claims (two spare in case some cannot be backed), the strongest first.`);
  }
  return rules.join(' ');
}

/**
 * "Key facts only": at most KEY_FACT_LIMIT claims, figures first, in the order given. A figure is a
 * number other than the subject's own name ("250" in "KTM 250 Adventure" is not one). A guard for
 * when the AI returns more than it was asked for.
 */
export function keyFacts<T extends { text: string }>(claims: readonly T[], topic = ''): T[] {
  const word = (w: string) =>
    w
      .toLowerCase()
      .replace(/[^\p{L}\p{N}.]/gu, '')
      .replace(/\.$/, '');
  const name = new Set(topic.split(/\s+/).map(word));
  const figure = (c: T) => c.text.split(/\s+/).some((w) => /\d/.test(w) && !name.has(word(w)));
  return [...claims.filter(figure), ...claims.filter((c) => !figure(c))].slice(0, KEY_FACT_LIMIT);
}

const PRONOUN_START = /^(it|its|they|them|their|these|those|this|that|he|she|his|her)\b/i;
const STOP = new Set(
  'a an the of to in on for and or about with how why what is are do does facts fact video kids children short explain explained'.split(' '),
);

/** The words of the topic that name the subject (for checking a query stays on it). */
export function subjectWords(topic: string): string[] {
  return topic
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));
}

/**
 * A search query that stays on the request's subject: a claim or query that does not mention the
 * subject at all ("They live in prides", "top speed") gets the topic in front of it.
 */
export function onSubject(query: string, topic: string): string {
  const q = query.trim().replace(/\s+/g, ' ');
  const subject = subjectWords(topic);
  if (!subject.length) return q;
  const lower = q.toLowerCase();
  const mentions = subject.some((w) => lower.includes(w.replace(/s$/, '')));
  if (mentions && !PRONOUN_START.test(q)) return q;
  return `${topic.trim().slice(0, 80)} ${q.replace(PRONOUN_START, '').trim()}`.trim();
}
