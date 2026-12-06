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

test('every script opens with its greeting and closes with its sign-off, never twice', async () => {
  const { withGreetingAndEnding, MockTextProvider } = await import('./index');
  const base = {
    greeting: 'Hi friends!',
    ending: 'Thanks for watching, follow for more!',
    scenes: [{ narration: 'Dogs can smell fear.' }, { narration: 'Dogs love walks.' }],
  };
  const fixed = withGreetingAndEnding(base);
  assert.equal(fixed.scenes[0]!.narration, 'Hi friends! Dogs can smell fear.');
  assert.equal(fixed.scenes[1]!.narration, 'Dogs love walks. Thanks for watching, follow for more!');
  assert.equal(base.scenes[0]!.narration, 'Dogs can smell fear.', 'input untouched');
  // Already said (any case or punctuation): left alone.
  const said = withGreetingAndEnding({
    ...base,
    scenes: [{ narration: 'hi friends - dogs can smell fear.' }, { narration: 'Dogs love walks. Thanks for watching; follow for more' }],
  });
  assert.equal(said.scenes[0]!.narration, 'hi friends - dogs can smell fear.');
  assert.equal(said.scenes[1]!.narration, 'Dogs love walks. Thanks for watching; follow for more');
  // Works for other scripts too (Nepali).
  const ne = withGreetingAndEnding({ greeting: 'नमस्ते साथीहरू!', ending: 'हेर्नुभएकोमा धन्यवाद!', scenes: [{ narration: 'कुकुरहरू साथी हुन्।' }] });
  assert.equal(ne.scenes[0]!.narration, 'नमस्ते साथीहरू! कुकुरहरू साथी हुन्। हेर्नुभएकोमा धन्यवाद!');
  // One scene, nothing to add, empty script: no crash.
  assert.deepEqual(withGreetingAndEnding({ scenes: [] }).scenes, []);
  const mock = await new MockTextProvider().generateScript({ topic: 'Dogs', verifiedClaims: [], language: 'en', targetDurationSec: 30 } as never);
  assert.match(mock.scenes[0]!.narration, /^Hi friends!/);
  assert.match(mock.scenes.at(-1)!.narration, /Thanks for watching\.$/);
});

test('model JSON with a trailing comma is repaired; other junk still fails', async () => {
  const { parseJsonReply } = await import('./json-reply');
  assert.deepEqual(parseJsonReply('{\n  "claims": [\n    {"text": "a, b"},\n  ],\n}'), { claims: [{ text: 'a, b' }] });
  assert.deepEqual(parseJsonReply('{"queries": ["x,]", "y",]}'), { queries: ['x,]', 'y'] }, 'commas inside strings stay');
  assert.deepEqual(parseJsonReply('```json\n{"a": [1, 2,]}\n```'), { a: [1, 2] });
  assert.throws(() => parseJsonReply('{"a": }'));
  assert.throws(() => parseJsonReply('no json here'));
});

test('a used-up daily AI allowance is explained plainly; other failures keep the status', async () => {
  const { textAiError } = await import('./index');
  const daily = {
    status: 429,
    text: async () => '{"error":{"details":[{"quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier"},{"retryDelay": "83050s"}]}}',
  };
  assert.equal(
    await textAiError(daily, 'x'),
    "The text AI's free daily limit is used up. It resets in about 23 hours. Add billing to the AI account or try again later.",
  );
  assert.equal(await textAiError({ status: 429, text: async () => 'slow down' }, 'api.example'), 'Text AI request to api.example failed with status 429');
  assert.equal(await textAiError({ status: 500, text: async () => '' }, 'api.example'), 'Text AI request to api.example failed with status 500');
});
