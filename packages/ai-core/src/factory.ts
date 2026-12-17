import { AnthropicAdapter, DEFAULT_ANTHROPIC_MODEL } from './adapters/anthropic.js';
import { FailoverLlmAdapter } from './adapters/failover.js';
import { GeminiAdapter } from './adapters/gemini.js';
import { MockLlmAdapter } from './adapters/mock.js';
import { OpenAiAdapter } from './adapters/openai.js';
import { type LlmAdapter, LlmError, type ProviderAttempt } from './llm.js';
import type { ScriptContext } from './scripts/context.js';
import { SCRIPT_SCHEMA_NAME, TRANSLATE_SCHEMA_NAME } from './scripts/generate.js';
import { heuristicScript, heuristicTranslate } from './scripts/heuristic.js';
import { parseUntrustedJson } from './scripts/prompt.js';
import type { ScriptContent } from './scripts/schema.js';
import { heuristicIntent } from './understanding/heuristic.js';
import { CONTENT_INTENT_SCHEMA_NAME } from './understanding/understand.js';

export const AI_PROVIDERS = ['openai', 'gemini', 'anthropic', 'mock'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export interface LlmConfig {
  /** The provider tried first; every other configured provider follows it as a fallback. */
  AI_PROVIDER: AiProvider;
  OPENAI_API_KEY?: string | undefined;
  OPENAI_MODEL: string;
  OPENAI_BASE_URL?: string | undefined;
  GEMINI_API_KEY?: string | undefined;
  GEMINI_MODEL?: string | undefined;
  /** Comma-separated Gemini models tried in order, e.g. the free AI Studio ones. */
  GEMINI_MODELS?: string | undefined;
  ANTHROPIC_API_KEY?: string | undefined;
  ANTHROPIC_MODEL?: string | undefined;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
/** Free-tier Gemini models, each with its own daily allowance (stable models, Dec 2026). */
export const DEFAULT_GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
] as const;

/**
 * Gemini models Google has shut down (they answer HTTP 404), mapped to the current model that
 * replaces them. A retired name left in GEMINI_MODEL or GEMINI_MODELS is swapped, so an old
 * setting cannot stop every script, research and chat job.
 */
export const RETIRED_GEMINI_MODELS: Readonly<Record<string, string>> = {
  'gemini-3.5-flash': 'gemini-3.8-flash',
  'gemini-3-pro-preview': 'gemini-3.8-flash',
  'gemini-3.1-flash-lite-preview': 'gemini-3.1-flash-lite',
  'gemini-2.0-flash': 'gemini-3.5-flash-lite',
  'gemini-2.0-flash-lite': 'gemini-3.1-flash-lite',
};

/**
 * Gemini models in order: GEMINI_MODEL first, then GEMINI_MODELS, then the free defaults as a
 * last resort. Retired names are replaced by their successors and duplicates dropped.
 */
export function geminiModels(c: Pick<LlmConfig, 'GEMINI_MODEL' | 'GEMINI_MODELS'>): string[] {
  const listed = c.GEMINI_MODELS?.split(',').map((m) => m.trim()) ?? [];
  return [
    ...new Set(
      [c.GEMINI_MODEL, ...listed, ...DEFAULT_GEMINI_MODELS]
        .filter((m): m is string => !!m)
        .map((m) => RETIRED_GEMINI_MODELS[m] ?? m),
    ),
  ];
}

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

/**
 * Every provider with a key, in failover order: OpenAI, then each Gemini model, then Claude, with
 * AI_PROVIDER moved to the front. One provider is used directly; several go through
 * {@link FailoverLlmAdapter}, so a busy or used-up provider hands over to the next.
 */
export function createLlmAdapter(
  c: LlmConfig,
  onAttempt?: (a: ProviderAttempt) => void,
): LlmAdapter {
  if (c.AI_PROVIDER === 'mock') return createMockLlm();
  const groups: Record<Exclude<AiProvider, 'mock'>, LlmAdapter[]> = {
    openai: c.OPENAI_API_KEY
      ? [
          new OpenAiAdapter({
            apiKey: c.OPENAI_API_KEY,
            model: c.OPENAI_MODEL,
            ...(c.OPENAI_BASE_URL ? { baseUrl: c.OPENAI_BASE_URL } : {}),
          }),
        ]
      : [],
    gemini: c.GEMINI_API_KEY
      ? geminiModels(c).map((model) => new GeminiAdapter({ apiKey: c.GEMINI_API_KEY ?? '', model }))
      : [],
    anthropic: c.ANTHROPIC_API_KEY
      ? [
          new AnthropicAdapter({
            apiKey: c.ANTHROPIC_API_KEY,
            model: c.ANTHROPIC_MODEL ?? DEFAULT_ANTHROPIC_MODEL,
          }),
        ]
      : [],
  };
  const order = [
    c.AI_PROVIDER,
    ...(['openai', 'gemini', 'anthropic'] as const).filter((p) => p !== c.AI_PROVIDER),
  ];
  const chain = order.flatMap((p) => groups[p]);
  const [only] = chain;
  if (!only) throw new LlmError(`No API key is configured for ${c.AI_PROVIDER}`, false);
  return chain.length === 1 ? only : new FailoverLlmAdapter(chain, Date.now, onAttempt);
}
