import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTextProvider, parseJsonReply } from './index';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('picks OpenAI when its key is set, the free Gemini tier next, else the mock', () => {
  assert.equal(createTextProvider({}).name, 'mock');
  assert.equal(createTextProvider({ OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g' }).name, 'openai');
  const g = createTextProvider({ GEMINI_API_KEY: 'g' });
  assert.equal(g.name, 'gemini');
  assert.equal(g.model, 'gemini-3.5-flash-lite');
  assert.equal(createTextProvider({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'g', OPENAI_API_KEY: 'o' }).name, 'gemini');
  assert.throws(() => createTextProvider({ AI_PROVIDER: 'ollama' }), /Unknown AI_PROVIDER/);
  assert.equal(createTextProvider({ AI_PROVIDER: 'mock', GEMINI_API_KEY: 'g' }).name, 'mock');
});

test('a chosen provider without its key fails loudly instead of silently using the mock', () => {
  assert.throws(() => createTextProvider({ AI_PROVIDER: 'gemini' }), /GEMINI_API_KEY/);
  assert.throws(() => createTextProvider({ AI_PROVIDER: 'openai' }), /OPENAI_API_KEY/);
  assert.throws(() => createTextProvider({ AI_PROVIDER: 'claude' }), /Unknown AI_PROVIDER/);
});

test("Gemini calls Google's OpenAI-compatible endpoint with the key as a bearer token", async () => {
  let url = '';
  let auth = '';
  let body: { model?: string } = {};
  globalThis.fetch = (async (u: string, init: RequestInit) => {
    url = u;
    auth = (init.headers as Record<string, string>).authorization ?? '';
    body = JSON.parse(String(init.body)) as { model?: string };
    return new Response(JSON.stringify({ choices: [{ message: { content: '```json\n{"queries":["cats purr"]}\n```' } }] }));
  }) as typeof fetch;
  const ai = createTextProvider({ GEMINI_API_KEY: 'free-key', GEMINI_MODEL: 'gemini-4-hydrogen' });
  assert.deepEqual(await ai.planResearch([{ text: 'Cats purr', type: 'FACT', mandatory: true, riskLevel: 'LOW', timeSensitive: false } as never]), [
    'cats purr',
  ]);
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.equal(auth, 'Bearer free-key');
  assert.equal(body.model, 'gemini-4-hydrogen');
});

test('JSON replies: plain or fenced objects parse, anything else is an error', () => {
  assert.deepEqual(parseJsonReply('{"a":1}'), { a: 1 });
  assert.deepEqual(parseJsonReply('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonReply('```\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonReply(undefined), {});
  assert.throws(() => parseJsonReply('Sure! Here is the JSON: {"a":1}'));
});
