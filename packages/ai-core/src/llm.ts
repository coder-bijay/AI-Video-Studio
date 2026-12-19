import type { z } from 'zod';

/** Provider-agnostic LLM adapter (PRD §10: OpenAI adapter, configurable model). */
export interface StructuredGenerationRequest<T extends z.ZodType> {
  system: string;
  /** Untrusted user / retrieved content. Adapters must keep it separate from instructions. */
  input: string;
  schema: T;
  schemaName: string;
  temperature?: number;
  signal?: AbortSignal;
  /** More time than usual for a long answer; never shortens an adapter's own limit. */
  timeoutMs?: number;
  /** Told about each provider tried (failover only), e.g. to show progress while it switches. */
  onAttempt?: (a: ProviderAttempt) => void;
}

/** One provider's try at a request: which one, how long, and why it failed. */
export interface ProviderAttempt {
  provider: string;
  model: string;
  ms: number;
  ok: boolean;
  status?: number | undefined;
  error?: string | undefined;
  /** How long it now sits out (0 when it answered or the failure was the request's own). */
  benchedMs: number;
}

export interface GenerationUsage {
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

export interface LlmAdapter {
  readonly provider: string;
  readonly model: string;
  generateStructured<T extends z.ZodType>(
    req: StructuredGenerationRequest<T>,
  ): Promise<{ output: z.infer<T>; usage: GenerationUsage }>;
}

/**
 * Provider failure with a message safe to store and show (never includes keys or raw bodies).
 * `retryable` tells the queue whether another attempt can help.
 */
/**
 * A model answer that parsed but broke the schema. The message names where (paths and rule codes,
 * never the values, which can quote untrusted input), so a failing field can be found in the logs.
 */
export function structureError(issues: readonly { path: PropertyKey[]; code: string }[]): LlmError {
  const where = issues
    .slice(0, 3)
    .map((i) => `${i.path.map(String).join('.') || '(root)'} ${i.code}`)
    .join('; ');
  return new LlmError(
    `AI response did not match the expected structure${where ? ` (${where})` : ''}`,
    true,
  );
}

export class LlmError extends Error {
  override name = 'LlmError';
  constructor(
    message: string,
    public readonly retryable: boolean,
    public readonly status?: number,
  ) {
    super(message);
  }
}
