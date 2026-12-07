/**
 * Staying within outside services' limits when many videos are made at once.
 *
 * - Semaphore: at most N calls to one service in flight per process; the rest queue up.
 * - politely(): a "busy" answer (429 / 503) is waited out (Retry-After, else growing back-off with
 *   jitter, capped) and tried again a few times, inside the same job, so a burst does not burn the
 *   job's own retries or stop auto mode.
 * - TtlCache: the same stock search within a few hours is answered from memory.
 */

export class Semaphore {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  constructor(private readonly max: number) {
    if (!Number.isInteger(max) || max < 1) throw new Error('Semaphore size must be a positive integer');
  }

  get inFlight() {
    return this.active;
  }
  get queued() {
    return this.waiting.length;
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      return await fn();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}

export interface RetryOptions {
  /** Extra tries after the first busy answer. */
  retries?: number;
  /** Longest single wait. */
  maxWaitMs?: number;
  /** First back-off when the service gives no Retry-After. */
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

interface Answer {
  status: number;
  headers?: { get(name: string): string | null } | null;
}

const BUSY = new Set([429, 503]);
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Seconds or an HTTP date → milliseconds to wait; null when absent or unreadable. */
export function retryAfterMs(value: string | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs >= 0) return secs * 1000;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

/** Calls `attempt` and, while the service says it is busy, waits and calls it again. Returns the last answer. */
export async function politely<R extends Answer>(attempt: () => Promise<R>, opts: RetryOptions = {}): Promise<R> {
  const retries = opts.retries ?? 3;
  const maxWait = opts.maxWaitMs ?? 20_000;
  const base = opts.baseDelayMs ?? 2_000;
  const sleep = opts.sleep ?? realSleep;
  const random = opts.random ?? Math.random;
  // A dropped connection (fetch's "fetch failed" TypeError) counts as busy; other errors are not retried.
  const once = async (last: boolean): Promise<R | null> => {
    try {
      return await attempt();
    } catch (e) {
      if (last || !(e instanceof TypeError)) throw e;
      return null;
    }
  };
  let res = await once(retries === 0);
  for (let i = 0; i < retries && (res === null || BUSY.has(res.status)); i++) {
    const told = res && retryAfterMs(res.headers?.get('retry-after'));
    const wait = Math.min(maxWait, told ?? base * 2 ** i * (0.75 + random() / 2));
    await sleep(wait);
    res = await once(i === retries - 1);
  }
  return res!;
}

/** Small time-limited cache; the oldest entry goes first when full. */
export class TtlCache<V> {
  private readonly map = new Map<string, { value: V; until: number }>();
  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 500,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.until < this.now()) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: V) {
    this.map.delete(key);
    this.map.set(key, { value, until: this.now() + this.ttlMs });
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      this.map.delete(oldest.value);
    }
  }

  get size() {
    return this.map.size;
  }
}

const aiPerModel = new Map<string, Semaphore>();
let aiLimit = 4;

/** Per-process limits for outside services; set once from config at start-up. */
export const providerLimits = {
  ai: new Semaphore(4),
  voice: new Semaphore(2),
  stock: new Semaphore(2),
  /**
   * AI_MAX_CONCURRENT calls at a time per AI model: each model (OpenAI, every free Gemini model,
   * Claude) has its own allowance, so a busy one never holds up calls that went on to another.
   */
  aiFor(key: string): Semaphore {
    let s = aiPerModel.get(key);
    if (!s) aiPerModel.set(key, (s = new Semaphore(aiLimit)));
    return s;
  },
};

export function configureProviderLimits(opts: { ai?: number; voice?: number; stock?: number }) {
  if (opts.ai && opts.ai !== aiLimit) {
    aiLimit = opts.ai;
    aiPerModel.clear();
  }
  if (opts.ai) providerLimits.ai = new Semaphore(opts.ai);
  if (opts.voice) providerLimits.voice = new Semaphore(opts.voice);
  if (opts.stock) providerLimits.stock = new Semaphore(opts.stock);
}
