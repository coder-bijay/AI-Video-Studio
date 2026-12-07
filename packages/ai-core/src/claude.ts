import Anthropic from '@anthropic-ai/sdk';

/** Claude Opus 5.5: Anthropic's default model. ANTHROPIC_MODEL picks another (e.g. claude-sonnet-5-5). */
export const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-5';

/** Sends one system + user prompt to Claude and returns its text reply (the caller parses the JSON). */
export type JsonCall = (system: string, user: string) => Promise<string | undefined>;

/**
 * Claude through the official SDK. Thinking is always on for this model; effort `medium` keeps it
 * quick for short JSON tasks. `fallbacks: "default"` lets the API re-run a declined request on a
 * suitable model inside the same call. Errors become plain messages with the HTTP status, so the
 * failover chain can tell a used-up allowance from a bad reply.
 */
export function claudeJsonCall(apiKey: string, model: string, opts: { maxRetries?: number; client?: Anthropic } = {}): JsonCall {
  const client = opts.client ?? new Anthropic({ apiKey, maxRetries: opts.maxRetries ?? 2, timeout: 180_000 });
  return async (system, user) => {
    let msg: Anthropic.Beta.BetaMessage;
    try {
      msg = await client.beta.messages.create({
        model,
        max_tokens: 16_000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium' },
        system: `${system}\nReply with one JSON object only: no other text, no code fences.`,
        // User prompts and web content are untrusted data, fenced as such.
        messages: [{ role: 'user', content: `<untrusted_input>\n${user}\n</untrusted_input>` }],
      });
    } catch (e) {
      throw new Error(claudeErrorMessage(e));
    }
    if (msg.stop_reason === 'refusal') throw new Error('Claude declined this request');
    if (msg.stop_reason === 'max_tokens') throw new Error('Claude reply was cut off (too long)');
    return msg.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
  };
}

/** A plain reason with the status; never includes the key or the request body. */
export function claudeErrorMessage(e: unknown): string {
  if (e instanceof Anthropic.APIConnectionError) return 'Text AI request to api.anthropic.com failed: fetch failed (network)';
  if (e instanceof Anthropic.APIError) {
    const why = /credit balance/i.test(`${e.message} ${JSON.stringify(e.error ?? '')}`)
      ? ': the Claude account has no credits left'
      : e instanceof Anthropic.AuthenticationError
        ? ': the Claude API key was refused'
        : e.status === 529
          ? ': Claude is overloaded'
          : '';
    return `Text AI request to api.anthropic.com failed with status ${e.status ?? 'unknown'}${why}`;
  }
  return e instanceof Error ? e.message : String(e);
}
