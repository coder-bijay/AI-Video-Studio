import type { z } from 'zod';

/** Provider-agnostic LLM adapter (PRD §10: OpenAI adapter, configurable model). */
export interface StructuredGenerationRequest<T extends z.ZodType> {
  system: string;
  /** Untrusted user / retrieved content. Adapters must keep it separate from instructions. */
  input: string;
  schema: T;
  schemaName: string;
  temperature?: number;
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
