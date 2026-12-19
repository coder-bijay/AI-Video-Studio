import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import {
  type GenerationUsage,
  type LlmAdapter,
  LlmError,
  structureError,
  type StructuredGenerationRequest,
} from '../llm.js';

export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5';

export interface AnthropicAdapterOptions {
  apiKey: string;
  model?: string;
  /** Low effort keeps the last-resort provider quick and cheap; it is raised per need. */
  effort?: 'low' | 'medium' | 'high';
  timeoutMs?: number;
  /** Tests only. */
  client?: Pick<Anthropic, 'beta'>;
}

/**
 * Claude (Messages API) with structured JSON output. The schema goes as `output_config.format`
 * (the SDK drops constraints the API does not take); the answer is validated again with Zod, as
 * for the other providers. Claude Opus 5.5 always thinks and takes no `temperature`, so the
 * request sets `effort` instead. A safety decline is re-run on a fallback model server-side.
 */
export class AnthropicAdapter implements LlmAdapter {
  readonly provider = 'anthropic';
  readonly model: string;
  private readonly effort: 'low' | 'medium' | 'high';
  private readonly timeoutMs: number;
  private readonly client: Pick<Anthropic, 'beta'>;

  constructor(opts: AnthropicAdapterOptions) {
    if (!opts.apiKey && !opts.client)
      throw new LlmError('Anthropic API key is not configured', false);
    this.model = opts.model ?? DEFAULT_ANTHROPIC_MODEL;
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    this.effort = opts.effort ?? 'medium';
    // The failover chain moves on quickly, so the SDK retries only once.
    this.client =
      opts.client ?? new Anthropic({ apiKey: opts.apiKey, maxRetries: 1, timeout: this.timeoutMs });
  }

  async generateStructured<T extends z.ZodType>(
    req: StructuredGenerationRequest<T>,
  ): Promise<{ output: z.infer<T>; usage: GenerationUsage }> {
    const started = Date.now();
    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await this.client.beta.messages.create(
        {
          model: this.model,
          max_tokens: 16_000,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: req.system,
          // The untrusted input stays in the user turn, apart from the instructions.
          messages: [{ role: 'user', content: req.input }],
          output_config: { effort: this.effort, format: zodOutputFormat(req.schema) },
        },
        {
          ...(req.signal ? { signal: req.signal } : {}),
          ...(req.timeoutMs && req.timeoutMs > this.timeoutMs ? { timeout: req.timeoutMs } : {}),
        },
      );
    } catch (err) {
      throw toLlmError(err);
    }

    if (message.stop_reason === 'refusal')
      throw new LlmError('The AI model declined this request', false);
    if (message.stop_reason === 'max_tokens')
      throw new LlmError('AI response was incomplete (max_output_tokens)', true);
    const text = message.content
      .map((b) => (b.type === 'text' ? b.text : ''))
      .join('')
      .trim();
    if (!text) throw new LlmError('AI response had no output', true);

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new LlmError('AI response was not valid JSON', true);
    }
    const result = req.schema.safeParse(parsed);
    if (!result.success) throw structureError(result.error.issues);
    return {
      output: result.data,
      usage: {
        provider: this.provider,
        // The model that answered: a fallback model when the first one declined.
        model: message.model,
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
        latencyMs: Date.now() - started,
      },
    };
  }
}

/** Typed SDK errors to a safe message; never the key or the raw body. */
function toLlmError(err: unknown): LlmError {
  if (
    err instanceof Anthropic.AuthenticationError ||
    err instanceof Anthropic.PermissionDeniedError
  )
    return new LlmError('AI provider rejected the credentials', false, err.status);
  if (err instanceof Anthropic.RateLimitError)
    return new LlmError('AI provider rate limit reached', true, 429);
  if (err instanceof Anthropic.APIConnectionTimeoutError)
    return new LlmError('AI provider timed out', true);
  if (err instanceof Anthropic.APIConnectionError)
    return new LlmError('Could not reach the AI provider', true);
  if (err instanceof Anthropic.APIError) {
    const raw: unknown = err.status;
    const status = typeof raw === 'number' ? raw : 0;
    const retryable = status === 408 || status === 409 || status >= 500;
    return new LlmError(`AI provider error (HTTP ${String(status)})`, retryable, status);
  }
  if (err instanceof Error && err.name === 'AbortError') return new LlmError('Cancelled', false);
  return new LlmError('AI provider error', true);
}
