import { GeminiAdapter } from './adapters/gemini.js';
import { MockLlmAdapter } from './adapters/mock.js';
import { OpenAiAdapter } from './adapters/openai.js';
import type { LlmAdapter } from './llm.js';
import type { ScriptContext } from './scripts/context.js';
import { SCRIPT_SCHEMA_NAME, TRANSLATE_SCHEMA_NAME } from './scripts/generate.js';
import { heuristicScript, heuristicTranslate } from './scripts/heuristic.js';
import { parseUntrustedJson } from './scripts/prompt.js';
import type { ScriptContent } from './scripts/schema.js';
import { heuristicIntent } from './understanding/heuristic.js';
import { CONTENT_INTENT_SCHEMA_NAME } from './understanding/understand.js';

export interface LlmConfig {
  AI_PROVIDER: 'openai' | 'gemini' | 'mock';
  OPENAI_API_KEY?: string | undefined;
  OPENAI_MODEL: string;
  OPENAI_BASE_URL?: string | undefined;
  GEMINI_API_KEY?: string | undefined;
  GEMINI_MODEL?: string | undefined;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

/** Keyless mock with the heuristic analyser (tests and local development only). */
export const createMockLlm = () =>
  new MockLlmAdapter({
    [CONTENT_INTENT_SCHEMA_NAME]: (req) => heuristicIntent(req.input),
    [SCRIPT_SCHEMA_NAME]: (req) => heuristicScript(parseUntrustedJson(req.input) as ScriptContext),
    [TRANSLATE_SCHEMA_NAME]: (req) => {
      const source = parseUntrustedJson(req.input) as ScriptContent;
      const target = /"language" to "(en|ne)"/.exec(req.input)?.[1] === 'ne' ? 'ne' : 'en';
      return heuristicTranslate(source, target, source.title);
    },
  });

export function createLlmAdapter(c: LlmConfig): LlmAdapter {
  if (c.AI_PROVIDER === 'mock') return createMockLlm();
  if (c.AI_PROVIDER === 'gemini')
    return new GeminiAdapter({
      apiKey: c.GEMINI_API_KEY ?? '',
      model: c.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL,
    });
  return new OpenAiAdapter({
    apiKey: c.OPENAI_API_KEY ?? '',
    model: c.OPENAI_MODEL,
    ...(c.OPENAI_BASE_URL ? { baseUrl: c.OPENAI_BASE_URL } : {}),
  });
}
