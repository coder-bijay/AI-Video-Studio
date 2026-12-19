import type { z } from 'zod';
import {
  type GenerationUsage,
  type LlmAdapter,
  LlmError,
  type ProviderAttempt,
  type StructuredGenerationRequest,
} from '../llm.js';

/** How long a provider sits out after a failure that will not clear right away. */
export const COOLDOWN_MS = {
  /** Rate limit or used-up allowance. */
  rateLimit: 60_000,
  /** Rejected key: wait long, the key will not fix itself. */
  credentials: 60 * 60_000,
  /** Server error or unreachable. */
  unavailable: 30_000,
  /** No answer in time: it will likely hang again, so other providers go first for a while. */
  timeout: 5 * 60_000,
  /** Unknown or retired model (HTTP 404): it will not come back on its own. */
  missingModel: 6 * 60 * 60_000,
} as const;

const cooldownFor = (e: LlmError): number => {
  // An account out of credit will not refill in a minute: skip it like a rejected key.
  if (e.status === 429 && /out of credit/i.test(e.message)) return COOLDOWN_MS.credentials;
  if (e.status === 429) return COOLDOWN_MS.rateLimit;
  if (e.status === 401 || e.status === 403) return COOLDOWN_MS.credentials;
  if (e.status === 404) return COOLDOWN_MS.missingModel;
  if (/timed out/i.test(e.message)) return COOLDOWN_MS.timeout;
  if (e.retryable && !/JSON|structure|incomplete|no output/.test(e.message))
    return COOLDOWN_MS.unavailable;
  return 0;
};

/** One provider's try, reported so slow or failing providers show in the logs. */
export type FailoverAttempt = ProviderAttempt;

/**
 * Tries each provider in order (for example OpenAI, then the free Gemini models, then Claude).
 * A provider that fails is skipped for the next one; one that is rate limited, rejects its key or
 * is down sits out for a while, so later requests go straight to one that works. When every
 * provider fails, the error says so plainly and is retryable if any failure was.
 */
/**
 * Longest wait for one provider while others are left to try (QA: a hung model held a script
 * for its full 90 s). The last provider keeps its own, longer timeout.
 */
export const ATTEMPT_TIMEOUT_MS = 45_000;

export class FailoverLlmAdapter implements LlmAdapter {
  readonly provider = 'failover';
  private readonly benchedUntil = new Map<LlmAdapter, number>();

  constructor(
    private readonly adapters: readonly LlmAdapter[],
    private readonly now: () => number = Date.now,
    private readonly onAttempt?: (a: FailoverAttempt) => void,
    private readonly attemptTimeoutMs: number = ATTEMPT_TIMEOUT_MS,
  ) {
    if (!adapters.length) throw new LlmError('No AI provider is configured', false);
  }

  get model(): string {
    return this.adapters.map((a) => `${a.provider}:${a.model}`).join(' → ');
  }

  async generateStructured<T extends z.ZodType>(
    req: StructuredGenerationRequest<T>,
  ): Promise<{ output: z.infer<T>; usage: GenerationUsage }> {
    const t = this.now();
    const ready = this.adapters.filter((a) => (this.benchedUntil.get(a) ?? 0) <= t);
    // When everyone is benched, try them all anyway rather than fail without asking.
    const order = ready.length ? ready : this.adapters;
    let retryable = false;
    let last: LlmError | null = null;
    const reasons: string[] = [];
    for (const a of order) {
      if (req.signal?.aborted) throw new LlmError('Cancelled', false);
      const started = this.now();
      const others = order.indexOf(a) < order.length - 1;
      const cap = AbortSignal.timeout(Math.max(this.attemptTimeoutMs, req.timeoutMs ?? 0));
      const signal = others ? (req.signal ? AbortSignal.any([req.signal, cap]) : cap) : req.signal;
      try {
        const r = await a.generateStructured({ ...req, ...(signal ? { signal } : {}) });
        this.benchedUntil.delete(a);
        this.report(req, {
          provider: a.provider,
          model: a.model,
          ms: this.now() - started,
          ok: true,
          benchedMs: 0,
        });
        return r;
      } catch (err) {
        let e = err instanceof LlmError ? err : new LlmError('AI provider error', true);
        if (req.signal?.aborted) throw new LlmError('Cancelled', false);
        // Our own cap ran out (the adapter may report it as cancelled or unreachable).
        if (others && cap.aborted) e = new LlmError('AI provider timed out', true);
        if (e.message === 'Cancelled') throw e;
        retryable ||= e.retryable;
        last = e;
        reasons.push(`${a.provider}:${a.model}: ${e.message}`);
        const cool = cooldownFor(e);
        if (cool) this.benchedUntil.set(a, this.now() + cool);
        this.report(req, {
          provider: a.provider,
          model: a.model,
          ms: this.now() - started,
          ok: false,
          status: e.status,
          error: e.message,
          benchedMs: cool,
        });
      }
    }
    if (order.length === 1 && last) throw last;
    // Name each provider's reason, so the person (and the Operations page) can see the cause:
    // a retired model, a used-up free allowance and a bad key need different fixes.
    const why = reasons.length ? ` (${reasons.join('; ')})` : '';
    throw new LlmError(
      retryable
        ? `Every AI provider is busy or unavailable right now; it will be tried again${why}`
        : `No AI provider could answer${why || `: ${last?.message ?? 'unknown error'}`}`,
      retryable,
      last?.status,
    );
  }

  private report(req: { onAttempt?: (a: FailoverAttempt) => void }, a: FailoverAttempt): void {
    for (const hook of [this.onAttempt, req.onAttempt]) {
      try {
        hook?.(a);
      } catch {
        // Reporting never changes the answer.
      }
    }
  }
}
