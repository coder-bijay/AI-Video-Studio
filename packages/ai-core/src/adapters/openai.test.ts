import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { contentIntentSchema } from '../understanding/intent.js';
import { strictJsonSchema } from './json-schema.js';
import { OpenAiAdapter } from './openai.js';

const schema = z.strictObject({ answer: z.string(), n: z.number().int().nullable() });
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (text: string) =>
  reply({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
    usage: { input_tokens: 10, output_tokens: 5 },
  });

describe('OpenAiAdapter', () => {
  it('sends a strict json_schema request and validates the result', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(ok('{"answer":"hi","n":null}'));
    const a = new OpenAiAdapter({ apiKey: 'sk-test-secret', model: 'm1', fetch: fetchMock });
    const r = await a.generateStructured({ system: 'S', input: 'I', schema, schemaName: 'x' });
    expect(r.output).toEqual({ answer: 'hi', n: null });
    expect(r.usage).toMatchObject({
      provider: 'openai',
      model: 'm1',
      inputTokens: 10,
      outputTokens: 5,
    });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://api.openai.com/v1/responses');
    const body = JSON.parse(init?.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: 'm1',
      instructions: 'S',
      store: false,
      text: { format: { type: 'json_schema', strict: true } },
    });
    expect(body.input).toEqual([{ role: 'user', content: 'I' }]);
  });

  it.each([
    [429, true, 'rate limit'],
    [503, true, 'HTTP 503'],
    [401, false, 'credentials'],
    [400, false, 'HTTP 400'],
  ])(
    'maps HTTP %i (retryable=%s) without leaking the key or body',
    async (status, retryable, msg) => {
      const a = new OpenAiAdapter({
        apiKey: 'sk-test-secret',
        model: 'm',
        fetch: () => Promise.resolve(reply({ error: { message: 'echo sk-test-secret' } }, status)),
      });
      const err = await a
        .generateStructured({ system: '', input: '', schema, schemaName: 'x' })
        .catch((e: unknown) => e);
      expect(err).toMatchObject({ name: 'LlmError', retryable });
      expect((err as Error).message).toContain(msg);
      expect((err as Error).message).not.toContain('sk-test');
    },
  );

  it('tells an account out of credit apart from a rate limit (OpenAI error code only)', async () => {
    const say = (body: unknown) =>
      new OpenAiAdapter({
        apiKey: 'sk-test-secret',
        model: 'm',
        fetch: () => Promise.resolve(reply(body, 429)),
      })
        .generateStructured({ system: '', input: '', schema, schemaName: 'x' })
        .catch((e: unknown) => (e as Error).message);
    expect(await say({ error: { code: 'insufficient_quota', message: 'sk-test-secret' } })).toBe(
      'AI provider account is out of credit',
    );
    // What OpenAI sends today for an account with no credit left.
    expect(
      await say({ error: { code: 'credit_balance_exhausted', type: 'insufficient_quota' } }),
    ).toBe('AI provider account is out of credit');
    expect(await say({ error: { code: 'rate_limit_exceeded' } })).toBe(
      'AI provider rate limit reached',
    );
    expect(await say('not json')).toBe('AI provider rate limit reached');
  });

  it('rejects refusals, invalid JSON and off-schema output', async () => {
    const run = (res: Response) =>
      new OpenAiAdapter({
        apiKey: 'k',
        model: 'm',
        fetch: () => Promise.resolve(res),
      }).generateStructured({
        system: '',
        input: '',
        schema,
        schemaName: 'x',
      });
    await expect(
      run(reply({ output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] })),
    ).rejects.toThrow('declined');
    await expect(run(ok('not json'))).rejects.toThrow('valid JSON');
    await expect(run(ok('{"answer":1}'))).rejects.toThrow('expected structure');
  });

  it('requires an API key', () => {
    expect(() => new OpenAiAdapter({ apiKey: '', model: 'm' })).toThrow('not configured');
  });
});

describe('strictJsonSchema', () => {
  it('marks every property required and closes every object', () => {
    const s = strictJsonSchema(contentIntentSchema) as {
      properties: Record<
        string,
        { properties?: unknown; additionalProperties?: unknown; required?: string[] }
      >;
      required: string[];
      additionalProperties: boolean;
    };
    expect(s.additionalProperties).toBe(false);
    expect(s.required.sort()).toEqual(Object.keys(s.properties).sort());
    expect(s.properties.audience?.additionalProperties).toBe(false);
    expect(JSON.stringify(s)).not.toMatch(/maxLength|maxItems|\$schema/);
  });
});
