import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createLlmAdapter, geminiModels } from '../factory.js';
import { type LlmAdapter, LlmError } from '../llm.js';
import { AnthropicAdapter } from './anthropic.js';
import { COOLDOWN_MS, FailoverLlmAdapter } from './failover.js';

const schema = z.strictObject({ answer: z.string() });
const req = { system: 'S', input: 'I', schema, schemaName: 'x' };
const usage = (provider: string) => ({
  provider,
  model: 'm',
  inputTokens: 1,
  outputTokens: 1,
  latencyMs: 1,
});

/** A provider that answers or fails as told, and counts its calls. */
function fake(provider: string, behave: () => Promise<unknown>) {
  const calls = vi.fn(behave);
  const a: LlmAdapter = {
    provider,
    model: `${provider}-model`,
    generateStructured: async () => ({ output: await calls(), usage: usage(provider) }) as never,
  };
  return { a, calls };
}
const ok = (answer: string) => () => Promise.resolve({ answer });
const fail = (e: LlmError) => () => Promise.reject(e);

describe('FailoverLlmAdapter', () => {
  it('hands over to the next provider and benches a rate-limited one for a while', async () => {
    let now = 1_000;
    const openai = fake('openai', fail(new LlmError('AI provider rate limit reached', true, 429)));
    const gemini = fake('gemini', ok('from gemini'));
    const llm = new FailoverLlmAdapter([openai.a, gemini.a], () => now);

    const r = await llm.generateStructured(req);
    expect(r.output).toEqual({ answer: 'from gemini' });
    expect(r.usage.provider).toBe('gemini');
    // Benched: the next request goes straight to Gemini.
    await llm.generateStructured(req);
    expect(openai.calls).toHaveBeenCalledTimes(1);
    // After the cooldown OpenAI is tried first again.
    now += COOLDOWN_MS.rateLimit + 1;
    await llm.generateStructured(req);
    expect(openai.calls).toHaveBeenCalledTimes(2);
    expect(llm.model).toBe('openai:openai-model → gemini:gemini-model');
  });

  it('benches an account that is out of credit for long, not one minute (QA: 97 s scripts)', async () => {
    let now = 1_000;
    const openai = fake(
      'openai',
      fail(new LlmError('AI provider account is out of credit', true, 429)),
    );
    const gemini = fake('gemini', ok('from gemini'));
    const llm = new FailoverLlmAdapter([openai.a, gemini.a], () => now);
    await llm.generateStructured(req);
    now += COOLDOWN_MS.rateLimit + 1;
    await llm.generateStructured(req);
    expect(openai.calls).toHaveBeenCalledTimes(1);
    now += COOLDOWN_MS.credentials;
    await llm.generateStructured(req);
    expect(openai.calls).toHaveBeenCalledTimes(2);
  });

  it('stops waiting for a hung provider when others are left, and benches it for longer', async () => {
    let now = 0;
    // Hangs until its signal aborts, like a model that never answers.
    const hung: LlmAdapter = {
      provider: 'gemini',
      model: 'slow',
      generateStructured: (r) =>
        new Promise((_, reject) => {
          r.signal?.addEventListener('abort', () => {
            reject(new LlmError('AI provider timed out', true));
          });
        }),
    };
    const hungCalls = vi.spyOn(hung, 'generateStructured');
    const good = fake('gemini2', ok('fast'));
    const llm = new FailoverLlmAdapter([hung, good.a], () => now, undefined, 30);
    const started = Date.now();
    await expect(llm.generateStructured(req)).resolves.toMatchObject({
      output: { answer: 'fast' },
    });
    expect(Date.now() - started).toBeLessThan(2_000);
    // Benched for the timeout cooldown, not the 30 s of a plain outage.
    now += COOLDOWN_MS.unavailable + 1;
    await llm.generateStructured(req);
    expect(hungCalls).toHaveBeenCalledTimes(1);
    now += COOLDOWN_MS.timeout;
    await llm.generateStructured(req);
    expect(hungCalls).toHaveBeenCalledTimes(2);
  });

  it('never caps the last provider left, and still stops at once on cancel', async () => {
    let resolveIt: (v: unknown) => void = () => undefined;
    const slowLast = fake('gemini', () => new Promise((r) => (resolveIt = r)));
    const llm = new FailoverLlmAdapter([slowLast.a], Date.now, undefined, 10);
    const p = llm.generateStructured(req);
    await new Promise((r) => setTimeout(r, 40)); // past the 10 ms cap
    resolveIt({ answer: 'late but fine' });
    await expect(p).resolves.toMatchObject({ output: { answer: 'late but fine' } });

    const ac = new AbortController();
    const hang: LlmAdapter = {
      provider: 'x',
      model: 'y',
      generateStructured: (r) =>
        new Promise((_, reject) => {
          r.signal?.addEventListener('abort', () => {
            reject(new LlmError('AI provider timed out', true));
          });
        }),
    };
    const two = new FailoverLlmAdapter([hang, fake('z', ok('no')).a]);
    const q = two.generateStructured({ ...req, signal: ac.signal });
    ac.abort();
    await expect(q).rejects.toThrow('Cancelled');
  });

  it('reports every try to the adapter hook and to the request hook, with its time', async () => {
    let now = 0;
    const busy = fake('gemini', () => {
      now += 9_000;
      return Promise.reject(new LlmError('AI provider error (HTTP 503)', true, 503));
    });
    const good = fake('gemini2', () => {
      now += 4_000;
      return Promise.resolve({ answer: 'ok' });
    });
    const global = vi.fn();
    const perRequest = vi.fn();
    const llm = new FailoverLlmAdapter([busy.a, good.a], () => now, global);
    await llm.generateStructured({ ...req, onAttempt: perRequest });
    const tries = [
      {
        provider: 'gemini',
        model: 'gemini-model',
        ms: 9_000,
        ok: false,
        status: 503,
        error: 'AI provider error (HTTP 503)',
        benchedMs: COOLDOWN_MS.unavailable,
      },
      { provider: 'gemini2', model: 'gemini2-model', ms: 4_000, ok: true, benchedMs: 0 },
    ];
    expect(global.mock.calls.map((c) => c[0])).toEqual(tries);
    expect(perRequest.mock.calls.map((c) => c[0])).toEqual(tries);
    // A hook that throws never changes the answer.
    const bad = new FailoverLlmAdapter(
      [good.a],
      () => now,
      () => {
        throw new Error('log down');
      },
    );
    await expect(bad.generateStructured(req)).resolves.toMatchObject({ output: { answer: 'ok' } });
  });

  it('moves on after a rejected key or a declined answer, without benching for a bad answer', async () => {
    const now = 0;
    const openai = fake(
      'openai',
      fail(new LlmError('AI provider rejected the credentials', false, 401)),
    );
    const gemini = fake('gemini', fail(new LlmError('AI response was not valid JSON', true)));
    const claude = fake('anthropic', ok('from claude'));
    const llm = new FailoverLlmAdapter([openai.a, gemini.a, claude.a], () => now);
    expect((await llm.generateStructured(req)).output).toEqual({ answer: 'from claude' });
    await llm.generateStructured(req);
    expect(openai.calls).toHaveBeenCalledTimes(1); // bad key: benched
    expect(gemini.calls).toHaveBeenCalledTimes(2); // bad JSON once: still tried
  });

  it('says plainly when every provider is busy, and keeps it retryable', async () => {
    const busy = new LlmError('AI provider rate limit reached', true, 429);
    const llm = new FailoverLlmAdapter([
      fake('openai', fail(busy)).a,
      fake('gemini', fail(busy)).a,
    ]);
    const err = await llm.generateStructured(req).catch((e: unknown) => e);
    expect(err).toMatchObject({ name: 'LlmError', retryable: true });
    expect((err as Error).message).toBe(
      'Every AI provider is busy or unavailable right now; it will be tried again ' +
        '(openai:openai-model: AI provider rate limit reached; gemini:gemini-model: AI provider rate limit reached)',
    );
    // All benched: they are still asked rather than failing without trying.
    const again = await llm.generateStructured(req).catch((e: unknown) => e);
    expect(again).toBeInstanceOf(LlmError);
  });

  it('stops at once when the job is cancelled', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const a = fake('openai', ok('x'));
    const llm = new FailoverLlmAdapter([a.a, fake('gemini', ok('y')).a]);
    await expect(llm.generateStructured({ ...req, signal: ctrl.signal })).rejects.toThrow(
      'Cancelled',
    );
    expect(a.calls).not.toHaveBeenCalled();
  });
});

describe('createLlmAdapter failover order', () => {
  const base = { OPENAI_MODEL: 'gpt-5.4-mini' };
  it('chains OpenAI, every Gemini model, then Claude; AI_PROVIDER goes first', () => {
    const all = {
      ...base,
      OPENAI_API_KEY: 'sk',
      GEMINI_API_KEY: 'g',
      ANTHROPIC_API_KEY: 'a',
    };
    expect(createLlmAdapter({ ...all, AI_PROVIDER: 'openai' }).model).toBe(
      'openai:gpt-5.4-mini → gemini:gemini-3.8-flash → gemini:gemini-3.5-flash-lite → gemini:gemini-3.1-flash-lite → anthropic:claude-opus-5-5',
    );
    expect(createLlmAdapter({ ...all, AI_PROVIDER: 'anthropic' }).model).toMatch(
      /^anthropic:claude-opus-5-5 → openai:gpt-5.4-mini → gemini:/,
    );
    expect(createLlmAdapter({ ...base, AI_PROVIDER: 'mock' }).provider).toBe('mock');
    expect(() => createLlmAdapter({ ...base, AI_PROVIDER: 'openai' })).toThrow(/No API key/);
  });
  it('reads the Gemini models from settings without repeats', () => {
    const defaults = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
    expect(geminiModels({ GEMINI_MODEL: 'b', GEMINI_MODELS: 'a, b ,c' })).toEqual([
      'b',
      'a',
      'c',
      ...defaults,
    ]);
    expect(geminiModels({})).toEqual(defaults);
  });
  it('swaps retired Gemini models for their successors', () => {
    // gemini-3.5-flash answers HTTP 404 since Google shut it down.
    expect(
      geminiModels({ GEMINI_MODEL: 'gemini-3.5-flash', GEMINI_MODELS: 'gemini-3.5-flash' }),
    ).toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  });
  it('benches a missing model for hours and names it in the error', async () => {
    let now = 0;
    const gone = fake(
      'gemini',
      fail(new LlmError('AI model "x" was not found (HTTP 404)', false, 404)),
    );
    const next = fake('gemini', ok('from next'));
    const llm = new FailoverLlmAdapter([gone.a, next.a], () => now);
    expect((await llm.generateStructured(req)).output).toEqual({ answer: 'from next' });
    now += COOLDOWN_MS.rateLimit * 10;
    await llm.generateStructured(req);
    expect(gone.calls).toHaveBeenCalledTimes(1);
  });
});

describe('AnthropicAdapter', () => {
  const client = (reply: unknown) => {
    const create = vi
      .fn()
      .mockImplementation(() =>
        reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply),
      );
    return {
      create,
      client: { beta: { messages: { create } } } as unknown as Pick<Anthropic, 'beta'>,
    };
  };
  const message = (text: string, stop = 'end_turn') => ({
    model: 'claude-opus-5-5',
    stop_reason: stop,
    content: [
      { type: 'thinking', thinking: '' },
      { type: 'text', text },
    ],
    usage: { input_tokens: 12, output_tokens: 4 },
  });

  it('asks for structured output with effort (no temperature) and checks the answer', async () => {
    const c = client(message('{"answer":"hi"}'));
    const a = new AnthropicAdapter({ apiKey: '', client: c.client });
    const r = await a.generateStructured({ ...req, temperature: 0.2 });
    expect(r.output).toEqual({ answer: 'hi' });
    expect(r.usage).toMatchObject({
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      inputTokens: 12,
    });
    const body = c.create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(body).toMatchObject({
      model: 'claude-opus-5-5',
      system: 'S',
      messages: [{ role: 'user', content: 'I' }],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema' } },
    });
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('thinking');
  });

  it('treats a decline, a cut-off and a wrong shape as errors', async () => {
    const run = (m: unknown): Promise<LlmError> =>
      new AnthropicAdapter({ apiKey: '', client: client(m).client }).generateStructured(req).then(
        () => {
          throw new Error('expected a failure');
        },
        (e: unknown) => e as LlmError,
      );
    expect(await run(message('', 'refusal'))).toMatchObject({ retryable: false });
    expect((await run(message('{"answer":', 'max_tokens'))).message).toMatch(/incomplete/);
    expect((await run(message('{"answer":3}'))).message).toMatch(/expected structure/);
    expect((await run(new Error('boom'))).message).toBe('AI provider error');
  });
});
