import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createLlmAdapter } from '../factory.js';
import { LlmError } from '../llm.js';
import { GeminiAdapter } from './gemini.js';

const schema = z.object({ answer: z.string(), n: z.number().nullable() });
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (text: string, finishReason = 'STOP') =>
  reply({
    candidates: [{ content: { parts: [{ text }] }, finishReason }],
    usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 5 },
  });
interface SentBody {
  systemInstruction: { parts: { text: string }[] };
  contents: unknown;
  generationConfig: Record<string, unknown>;
}
const sent = (init: RequestInit | undefined) => JSON.parse(init?.body as string) as SentBody;
const req = { system: 'Be brief.', input: 'untrusted text', schema, schemaName: 'answer' };

describe('GeminiAdapter', () => {
  it('sends instructions apart from input, asks for JSON and validates the reply', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(ok('{"answer":"hi","n":null}'));
    const a = new GeminiAdapter({ apiKey: 'g-secret', model: 'gemini-x', fetch: fetchMock });
    const r = await a.generateStructured({ ...req, temperature: 0.2 });
    expect(r.output).toEqual({ answer: 'hi', n: null });
    expect(r.usage).toMatchObject({ provider: 'gemini', model: 'gemini-x', inputTokens: 12 });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url as string).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent',
    );
    expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('g-secret');
    expect(url as string).not.toContain('g-secret');
    const body = sent(init);
    expect(body.systemInstruction.parts[0]?.text).toContain('Be brief.');
    expect(body.systemInstruction.parts[0]?.text).not.toContain('untrusted text');
    expect(body.contents).toEqual([{ role: 'user', parts: [{ text: 'untrusted text' }] }]);
    expect(body.generationConfig).toMatchObject({
      responseMimeType: 'application/json',
      temperature: 0.2,
    });
    expect(body.generationConfig.responseJsonSchema).toBeDefined();
  });

  it('retries once without the schema field when the model refuses it', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply({ error: {} }, 400))
      .mockResolvedValueOnce(ok('```json\n{"answer":"ok","n":1}\n```'));
    const a = new GeminiAdapter({ apiKey: 'k', model: 'm', fetch: fetchMock });
    expect((await a.generateStructured(req)).output).toEqual({ answer: 'ok', n: 1 });
    const second = sent(fetchMock.mock.calls[1]?.[1]);
    expect(second.generationConfig.responseJsonSchema).toBeUndefined();
  });

  it.each([
    [429, true, 'rate limit'],
    [403, false, 'credentials'],
    [503, true, 'HTTP 503'],
  ])('maps HTTP %i to a safe error (retryable %s)', async (status, retryable, text) => {
    const a = new GeminiAdapter({
      apiKey: 'g-secret',
      model: 'm',
      fetch: () => Promise.resolve(reply({ error: { message: 'echo g-secret' } }, status)),
    });
    const err = await a.generateStructured(req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).retryable).toBe(retryable);
    expect((err as LlmError).message).toContain(text);
    expect((err as LlmError).message).not.toContain('g-secret');
  });

  it('refuses blocked, truncated and malformed replies', async () => {
    const run = (res: Response) =>
      new GeminiAdapter({ apiKey: 'k', model: 'm', fetch: () => Promise.resolve(res) })
        .generateStructured(req)
        .then(
          () => new LlmError('expected a failure', false),
          (e: unknown) => e as LlmError,
        );
    expect((await run(reply({ promptFeedback: { blockReason: 'SAFETY' } }))).message).toMatch(
      /declined/,
    );
    expect((await run(ok('{"answer":"a"', 'MAX_TOKENS'))).message).toMatch(/incomplete/);
    expect((await run(ok('not json'))).message).toMatch(/valid JSON/);
    expect((await run(ok('{"answer":3}'))).message).toMatch(/expected structure/);
  });

  it('is chosen by the factory for AI_PROVIDER=gemini', () => {
    const llm = createLlmAdapter({
      AI_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'k',
      GEMINI_MODEL: 'gemini-3.8-flash',
      GEMINI_MODELS: 'gemini-3.8-flash',
      OPENAI_MODEL: 'unused',
    });
    // The chosen model first; the other free models follow as fallbacks.
    expect(llm.model).toMatch(/^gemini:gemini-3\.8-flash → gemini:gemini-3\.5-flash-lite/);
  });
});
