import { MockLlmAdapter } from './adapters/mock.js';
import { OpenAiAdapter } from './adapters/openai.js';
import type { LlmAdapter } from './llm.js';
import { heuristicIntent } from './understanding/heuristic.js';
import { CONTENT_INTENT_SCHEMA_NAME } from './understanding/understand.js';

export interface LlmConfig {
  AI_PROVIDER: 'openai' | 'mock';
  OPENAI_API_KEY?: string | undefined;
  OPENAI_MODEL: string;
  OPENAI_BASE_URL?: string | undefined;
}

/** Keyless mock with the heuristic analyser (tests and local development only). */
export const createMockLlm = () =>
  new MockLlmAdapter({ [CONTENT_INTENT_SCHEMA_NAME]: (req) => heuristicIntent(req.input) });

export function createLlmAdapter(c: LlmConfig): LlmAdapter {
  if (c.AI_PROVIDER === 'mock') return createMockLlm();
  return new OpenAiAdapter({
    apiKey: c.OPENAI_API_KEY ?? '',
    model: c.OPENAI_MODEL,
    ...(c.OPENAI_BASE_URL ? { baseUrl: c.OPENAI_BASE_URL } : {}),
  });
}
