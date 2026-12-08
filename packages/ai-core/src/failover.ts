import type { Classification, EvidenceJudgement, ExtractedClaim, FoundSource, ScriptRequest, SuggestedPage, TextAIProvider } from './index';
import type { StructuredScript } from '@avs/shared-types';
import type { FactBriefOptions } from './fact-plan';

/**
 * How long a text AI is left out after a failure. A used-up daily allowance, missing credits or a
 * refused key keep it out for longer; a busy or dropped answer for a minute. Other errors (a reply
 * that is not valid JSON, say) move this one call on without benching the provider.
 */
export function cooldownMs(error: unknown): number {
  const m = error instanceof Error ? error.message : String(error ?? '');
  if (/daily limit is used up/i.test(m)) {
    const h = Number(/resets in about (\d+) hour/i.exec(m)?.[1]);
    return (Number.isFinite(h) && h > 0 ? h : 1) * 3_600_000;
  }
  // Model retired or unknown for this key: leave it out for a day.
  if (/status 404\b|no longer available/i.test(m)) return 24 * 3_600_000;
  if (/no credits|credit balance|insufficient_quota|billing|key was refused|status (401|402|403)\b/i.test(m)) return 3_600_000;
  if (
    /status (408|425|429|500|502|503|504|529)\b|overloaded|unavailable|high demand|fetch failed|timed? ?out|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|network/i.test(
      m,
    )
  )
    return 60_000;
  return 0;
}

export type AiStrategy = 'failover' | 'balance';

/**
 * Several text AIs behind one: each call goes to the first one that is not benched (failover), or
 * to the next in turn (balance), and moves on to the others when it fails, so a used-up OpenAI or
 * Gemini allowance never stops the flow. When every AI fails, the error says why for each, keeping
 * a "daily limit" message first when all of them are used up so auto mode waits for the reset.
 */
export class FailoverTextProvider implements TextAIProvider {
  private readonly benchedUntil = new Map<number, number>();
  private turn = 0;
  private last = 0;

  constructor(
    private readonly providers: TextAIProvider[],
    private readonly strategy: AiStrategy = 'failover',
    private readonly now: () => number = Date.now,
    private readonly log: (line: string) => void = (l) => console.warn(l),
  ) {
    if (!providers.length) throw new Error('FailoverTextProvider needs at least one text AI');
  }

  /** The AI that answered last (the first one before any call). */
  get name() {
    return this.providers[this.last]!.name;
  }
  get model() {
    return this.providers[this.last]!.model;
  }
  /** Names in order, e.g. "openai → gemini/gemini-3.5-flash → claude". Models shown when one AI appears twice. */
  get chain() {
    return this.providers.map((p, i) => this.label(i)).join(' → ');
  }

  private label(i: number) {
    const p = this.providers[i]!;
    return this.providers.filter((q) => q.name === p.name).length > 1 ? `${p.name}/${p.model}` : p.name;
  }

  /** Ready AIs first (in order, or rotated for balance), then benched ones, soonest back first. */
  private order(): number[] {
    const t = this.now();
    const all = this.providers.map((_, i) => i);
    const ready = all.filter((i) => (this.benchedUntil.get(i) ?? 0) <= t);
    if (this.strategy === 'balance' && ready.length > 1) {
      const k = this.turn++ % ready.length;
      ready.push(...ready.splice(0, k));
    }
    const benched = all.filter((i) => !ready.includes(i)).sort((a, b) => this.benchedUntil.get(a)! - this.benchedUntil.get(b)!);
    return [...ready, ...benched];
  }

  private async run<T>(what: string, call: (p: TextAIProvider) => Promise<T>): Promise<T> {
    const failures: { name: string; error: unknown }[] = [];
    const order = this.order();
    for (const [n, i] of order.entries()) {
      const p = this.providers[i]!;
      try {
        const out = await call(p);
        this.benchedUntil.delete(i);
        this.last = i;
        return out;
      } catch (e) {
        failures.push({ name: this.label(i), error: e });
        const pause = cooldownMs(e);
        if (pause) this.benchedUntil.set(i, this.now() + pause);
        const next = order[n + 1];
        if (next !== undefined) {
          const why = (e instanceof Error ? e.message : String(e)).slice(0, 160);
          this.log(`[ai] ${what}: ${this.label(i)} failed (${why}); trying ${this.label(next)}`);
        }
      }
    }
    throw combinedError(failures);
  }

  classify(prompt: string, projectContext: string): Promise<Classification> {
    return this.run('classify', (p) => p.classify(prompt, projectContext));
  }
  extractClaims(prompt: string, c: Classification, opts?: FactBriefOptions): Promise<ExtractedClaim[]> {
    return this.run('extract facts', (p) => p.extractClaims(prompt, c, opts));
  }
  planResearch(claims: ExtractedClaim[], topic?: string): Promise<string[]> {
    return this.run('plan research', (p) => p.planResearch(claims, topic));
  }
  suggestSources(query: string): Promise<SuggestedPage[]> {
    return this.run('suggest sources', (p) => p.suggestSources(query));
  }
  judgeEvidence(claim: string, source: FoundSource, topic?: string): Promise<EvidenceJudgement> {
    return this.run('judge evidence', (p) => p.judgeEvidence(claim, source, topic));
  }
  generateScript(req: ScriptRequest): Promise<StructuredScript> {
    return this.run('write script', (p) => p.generateScript(req));
  }
}

function combinedError(failures: { name: string; error: unknown }[]): Error {
  if (failures.length === 1 && failures[0]!.error instanceof Error) return failures[0]!.error;
  const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const daily = failures.filter((f) => /daily limit is used up/i.test(msg(f.error)));
  // Something that may pass in minutes (busy, dropped, odd reply) leads; when only used-up
  // allowances, missing credits or refused keys are left, the soonest daily reset leads so auto
  // mode waits for it.
  const passing = failures.find((f) => cooldownMs(f.error) < 3_600_000 && !daily.includes(f));
  const lead = passing ?? daily.sort((a, b) => cooldownMs(a.error) - cooldownMs(b.error))[0] ?? failures[0]!;
  // The others in short. A used-up allowance is not quoted word for word: auto mode reads "daily
  // limit is used up" as "wait for the reset", which must only happen when that leads.
  const rest = failures
    .filter((f) => f !== lead)
    .map((f) => `${f.name}: ${daily.includes(f) ? 'free allowance used up for today' : msg(f.error).slice(0, 140)}`);
  return new Error(`${msg(lead.error)} (${lead.name}; also tried ${rest.join('; ')})`);
}
