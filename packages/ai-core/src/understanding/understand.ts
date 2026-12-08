import type { GenerationUsage, LlmAdapter } from '../llm.js';
import { type ContentIntent, contentIntentSchema } from './intent.js';
import { buildUnderstandingPrompt, type UnderstandingInput } from './prompt.js';
import { detectRiskSignals, maxRisk } from './signals.js';

export const CONTENT_INTENT_SCHEMA_NAME = 'content_intent';

/**
 * Deterministic safeguards applied after the model (PRD §5.1, §15): risk can only be raised,
 * factual content always expects verification, explicit preferences win, and a request
 * without a topic always asks for clarification.
 */
export function finalizeIntent(raw: ContentIntent, input: UnderstandingInput): ContentIntent {
  const userText = [
    ...input.conversation.filter((t) => t.role === 'USER').map((t) => t.content),
    ...input.attachments.map((a) => a.text),
  ].join('\n');
  const detected = detectRiskSignals(userText);
  const intent: ContentIntent = {
    ...raw,
    riskLevel: maxRisk(raw.riskLevel, detected.floor),
    riskSignals: [...new Set([...raw.riskSignals, ...detected.signals])],
    factualClaimsExpected: raw.contentType === 'FICTIONAL' ? raw.factualClaimsExpected : true,
    language: input.preferences.language ?? raw.language,
    durationSec: input.preferences.durationSec ?? raw.durationSec,
    deliverables: raw.deliverables.length ? raw.deliverables : ['SHORT_VIDEO'],
    clarifyingQuestions: raw.clarifyingQuestions.slice(0, 3),
  };
  if (!input.project.languages.includes(intent.language))
    intent.language = input.project.defaultLanguage;
  if (!intent.topic.trim()) {
    intent.needsClarification = true;
    if (!intent.clarifyingQuestions.length) {
      intent.clarifyingQuestions = ['What topic or subject should the video be about?'];
    }
  }
  if (intent.needsClarification && !intent.clarifyingQuestions.length) {
    intent.clarifyingQuestions = [
      'Could you add a little more detail about what the video should cover?',
    ];
  }
  return intent;
}

/** Natural-language reply shown in the chat alongside the structured intent. */
export function intentReply(intent: ContentIntent): string {
  if (intent.needsClarification) {
    return `I need a bit more detail before I can plan this video:\n${intent.clarifyingQuestions.map((q) => `- ${q}`).join('\n')}`;
  }
  return `${intent.summary}\nCheck the details below. You can correct anything by replying, or create a content item from it.`;
}

export async function understandContent(
  llm: LlmAdapter,
  input: UnderstandingInput,
  signal?: AbortSignal,
): Promise<{ intent: ContentIntent; usage: GenerationUsage; reply: string }> {
  const prompt = buildUnderstandingPrompt(input);
  const { output, usage } = await llm.generateStructured({
    ...prompt,
    schema: contentIntentSchema,
    schemaName: CONTENT_INTENT_SCHEMA_NAME,
    ...(signal ? { signal } : {}),
  });
  const intent = finalizeIntent(output, input);
  return { intent, usage, reply: intentReply(intent) };
}
