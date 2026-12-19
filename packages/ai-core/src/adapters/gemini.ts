import type { z } from 'zod';
import {
  type GenerationUsage,
  type LlmAdapter,
  LlmError,
  structureError,
  type StructuredGenerationRequest,
} from '../llm.js';
import { strictJsonSchema } from './json-schema.js';

export interface GeminiAdapterOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

interface GenerateContentBody {
  candidates?: {
    content?: { parts?: { text?: string; thought?: boolean }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
}

const BLOCKED = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION']);

/**
 * Google Gemini (generateContent) with JSON output. The JSON schema is sent as
 * `responseJsonSchema` and also written into the instructions, so models or API versions that
 * ignore the field still answer in shape. The output is validated again with Zod, as for OpenAI.
 */
export class GeminiAdapter implements LlmAdapter {
  readonly provider = 'gemini';
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: GeminiAdapterOptions) {
    if (!opts.apiKey) throw new LlmError('Gemini API key is not configured', false);
    this.apiKey = opts.apiKey;
    this.model = opts.model;
    this.baseUrl = (opts.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(
      /\/$/,
      '',
    );
    this.timeoutMs = opts.timeoutMs ?? 90_000;
    this.fetchImpl = opts.fetch ?? fetch;
  }

  async generateStructured<T extends z.ZodType>(
    req: StructuredGenerationRequest<T>,
  ): Promise<{ output: z.infer<T>; usage: GenerationUsage }> {
    const started = Date.now();
    const schema = strictJsonSchema(req.schema);
    let res = await this.call(req, schema, true);
    // Older models refuse `responseJsonSchema`: ask again with the schema in the instructions only.
    if (res.status === 400) res = await this.call(req, schema, false);

    if (!res.ok) {
      const retryable =
        res.status === 408 || res.status === 409 || res.status === 429 || res.status >= 500;
      const message =
        res.status === 401 || res.status === 403
          ? 'AI provider rejected the credentials'
          : res.status === 404
            ? `AI model "${this.model}" was not found (HTTP 404); it may be retired, so update GEMINI_MODEL / GEMINI_MODELS`
            : res.status === 429
              ? 'AI provider rate limit reached'
              : `AI provider error (HTTP ${String(res.status)})`;
      throw new LlmError(message, retryable, res.status);
    }

    const body = (await res.json()) as GenerateContentBody;
    if (body.promptFeedback?.blockReason)
      throw new LlmError('The AI model declined this request', false);
    const candidate = body.candidates?.[0];
    if (candidate?.finishReason && BLOCKED.has(candidate.finishReason))
      throw new LlmError('The AI model declined this request', false);
    if (candidate?.finishReason === 'MAX_TOKENS')
      throw new LlmError('AI response was incomplete (max_output_tokens)', true);
    const text = (candidate?.content?.parts ?? [])
      .filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('')
      .trim();
    if (!text) throw new LlmError('AI response had no output', true);

    let parsed: unknown;
    try {
      parsed = JSON.parse(stripFence(text));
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
        inputTokens: body.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: body.usageMetadata?.candidatesTokenCount ?? 0,
        latencyMs: Date.now() - started,
      },
    };
  }

  private async call<T extends z.ZodType>(
    req: StructuredGenerationRequest<T>,
    schema: unknown,
    withSchemaField: boolean,
  ): Promise<Response> {
    const limit = AbortSignal.timeout(Math.max(this.timeoutMs, req.timeoutMs ?? 0));
    const signal = req.signal ? AbortSignal.any([req.signal, limit]) : limit;
    const system =
      `${req.system}\n\nAnswer with one JSON object only (no prose, no code fences) that ` +
      `matches this JSON Schema ("${req.schemaName}"):\n${JSON.stringify(schema)}`;
    try {
      return await this.fetchImpl(
        `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent`,
        {
          method: 'POST',
          signal,
          headers: { 'x-goog-api-key': this.apiKey, 'content-type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            // The untrusted input stays in the user turn, apart from the instructions.
            contents: [{ role: 'user', parts: [{ text: req.input }] }],
            generationConfig: {
              responseMimeType: 'application/json',
              ...(withSchemaField ? { responseJsonSchema: schema } : {}),
              ...(req.temperature === undefined ? {} : { temperature: req.temperature }),
            },
          }),
        },
      );
    } catch (err) {
      const timeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new LlmError(
        timeout ? 'AI provider timed out' : 'Could not reach the AI provider',
        true,
      );
    }
  }
}

/** Some models wrap JSON in ```json fences despite the instructions. */
function stripFence(text: string): string {
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(text);
  return m?.[1] ?? text;
}
