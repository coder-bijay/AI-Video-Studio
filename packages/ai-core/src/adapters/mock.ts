import type { z } from 'zod';
import {
  type GenerationUsage,
  type LlmAdapter,
  LlmError,
  type StructuredGenerationRequest,
} from '../llm.js';

export type MockResponder = (req: StructuredGenerationRequest<z.ZodType>) => unknown;

/**
 * Deterministic adapter for tests and keyless local development. Responders are keyed by
 * schema name; output is validated with the same schema as a real provider's.
 */
export class MockLlmAdapter implements LlmAdapter {
  readonly provider = 'mock';
  readonly model = 'mock-1';
  readonly calls: StructuredGenerationRequest<z.ZodType>[] = [];

  constructor(private readonly responders: Record<string, MockResponder>) {}

  generateStructured<T extends z.ZodType>(
    req: StructuredGenerationRequest<T>,
  ): Promise<{ output: z.infer<T>; usage: GenerationUsage }> {
    this.calls.push(req);
    const responder = this.responders[req.schemaName];
    if (!responder)
      return Promise.reject(new LlmError(`No mock response for ${req.schemaName}`, false));
    const result = req.schema.safeParse(responder(req));
    if (!result.success) {
      return Promise.reject(
        new LlmError('AI response did not match the expected structure', false),
      );
    }
    return Promise.resolve({
      output: result.data,
      usage: {
        provider: this.provider,
        model: this.model,
        inputTokens: Math.ceil(req.input.length / 4),
        outputTokens: 0,
        latencyMs: 0,
      },
    });
  }
}
