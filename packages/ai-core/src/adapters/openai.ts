import type { z } from 'zod';
import {
  type GenerationUsage,
  type LlmAdapter,
  LlmError,
  structureError,
  type StructuredGenerationRequest,
} from '../llm.js';
import { strictJsonSchema } from './json-schema.js';

export interface OpenAiAdapterOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

interface ResponsesApiBody {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

/**
 * OpenAI Responses API adapter with strict JSON-schema output. The output is validated again
 * with Zod: the provider's schema enforcement is a convenience, not the trust boundary.
 */
export class OpenAiAdapter implements LlmAdapter {
  readonly provider = 'openai';
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: OpenAiAdapterOptions) {
    if (!opts.apiKey) throw new LlmError('OpenAI API key is not configured', false);
    this.apiKey = opts.apiKey;
    this.model = opts.model;
    this.baseUrl = (opts.baseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '');
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.fetchImpl = opts.fetch ?? fetch;
  }

  async generateStructured<T extends z.ZodType>(
    req: StructuredGenerationRequest<T>,
  ): Promise<{ output: z.infer<T>; usage: GenerationUsage }> {
    const started = Date.now();
    const limit = AbortSignal.timeout(Math.max(this.timeoutMs, req.timeoutMs ?? 0));
    const signal = req.signal ? AbortSignal.any([req.signal, limit]) : limit;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/responses`, {
        method: 'POST',
        signal,
        headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          instructions: req.system,
          input: [{ role: 'user', content: req.input }],
          text: {
            format: {
              type: 'json_schema',
              name: req.schemaName,
              schema: strictJsonSchema(req.schema),
              strict: true,
            },
          },
          ...(req.temperature === undefined ? {} : { temperature: req.temperature }),
          store: false,
        }),
      });
    } catch (err) {
      const timeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new LlmError(
        timeout ? 'AI provider timed out' : 'Could not reach the AI provider',
        true,
      );
    }

    if (!res.ok) {
      // Status and OpenAI's error code only: bodies can echo request content and are not stored.
      const code = res.status === 429 ? await errorCode(res) : null;
      const retryable =
        res.status === 408 || res.status === 409 || res.status === 429 || res.status >= 500;
      const message =
        res.status === 401 || res.status === 403
          ? 'AI provider rejected the credentials'
          : code && OUT_OF_CREDIT.has(code)
            ? 'AI provider account is out of credit'
            : res.status === 429
              ? 'AI provider rate limit reached'
              : `AI provider error (HTTP ${String(res.status)})`;
      throw new LlmError(message, retryable, res.status);
    }

    const body = (await res.json()) as ResponsesApiBody;
    const parts = (body.output ?? []).flatMap((o) =>
      o.type === 'message' ? (o.content ?? []) : [],
    );
    if (parts.some((p) => p.type === 'refusal'))
      throw new LlmError('The AI model declined this request', false);
    if (body.status === 'incomplete') {
      throw new LlmError(
        `AI response was incomplete (${body.incomplete_details?.reason ?? 'unknown'})`,
        true,
      );
    }
    const text = parts.find((p) => p.type === 'output_text')?.text;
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
        model: this.model,
        inputTokens: body.usage?.input_tokens ?? 0,
        outputTokens: body.usage?.output_tokens ?? 0,
        latencyMs: Date.now() - started,
      },
    };
  }
}

/** OpenAI's codes for an account without credit (it sends either as `code` or as `type`). */
const OUT_OF_CREDIT = new Set(['insufficient_quota', 'credit_balance_exhausted']);

/**
 * OpenAI's machine-readable error: `type` when it names a lack of credit (it may come with a
 * more specific `code`, e.g. credit_balance_exhausted), else `code`, else null.
 */
async function errorCode(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { error?: { code?: unknown; type?: unknown } };
    const known = (v: unknown) => (typeof v === 'string' && /^[a-z_]{1,64}$/.test(v) ? v : null);
    const code = known(body.error?.code);
    const type = known(body.error?.type);
    if (type && OUT_OF_CREDIT.has(type)) return type;
    return code ?? type;
  } catch {
    return null;
  }
}
