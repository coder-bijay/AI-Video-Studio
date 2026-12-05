import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTextProvider, createVoiceProvider } from './index';
import { providerBaseUrl } from './provider-url';

test('base URLs: https anywhere, plain http only on this machine, defaults when empty', () => {
  assert.equal(providerBaseUrl('', 'https://api.openai.com/v1', 'X'), 'https://api.openai.com/v1');
  assert.equal(providerBaseUrl(' https://api.groq.com/openai/v1/ ', 'https://d', 'X'), 'https://api.groq.com/openai/v1');
  assert.equal(providerBaseUrl('http://localhost:11434/v1', 'https://d', 'X'), 'http://localhost:11434/v1');
  assert.equal(providerBaseUrl('http://host.docker.internal:11434/v1', 'https://d', 'X'), 'http://host.docker.internal:11434/v1');
  for (const bad of ['http://api.example.com/v1', 'ftp://x', 'not a url', 'https://user:pw@x.com', 'https://x.com/v1?key=1', 'file:///etc/passwd']) {
    assert.throws(() => providerBaseUrl(bad, 'https://d', 'OPENAI_BASE_URL'), /OPENAI_BASE_URL/, bad);
  }
});

test('the text and voice providers call the configured base URL', async () => {
  const seen: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL) => {
    seen.push(String(url));
    return String(url).endsWith('/voices')
      ? new Response(JSON.stringify({ voices: [] }), { status: 200 })
      : new Response(JSON.stringify({ choices: [{ message: { content: '{"queries":["q"]}' } }] }), { status: 200 });
  }) as typeof fetch;
  try {
    const ai = createTextProvider({ OPENAI_API_KEY: 'k', OPENAI_BASE_URL: 'http://localhost:11434/v1', OPENAI_MODEL: 'llama3.1' });
    assert.equal(ai.model, 'llama3.1');
    await ai.planResearch([{ text: 'c', type: 'FACTUAL', mandatory: true, riskLevel: 'LOW', timeSensitive: false }]);
    await createVoiceProvider({ ELEVENLABS_API_KEY: 'k', ELEVENLABS_BASE_URL: 'https://eu.api.elevenlabs.io/v1' })!.listVoices();
    assert.deepEqual(seen, ['http://localhost:11434/v1/chat/completions', 'https://eu.api.elevenlabs.io/v1/voices']);
  } finally {
    globalThis.fetch = real;
  }
});

test('defaults stay on the official hosts; a bad URL fails at startup, not mid-job', () => {
  assert.equal(createTextProvider({}).name, 'mock');
  assert.equal(createVoiceProvider({}), null);
  assert.throws(() => createTextProvider({ OPENAI_API_KEY: 'k', OPENAI_BASE_URL: 'http://evil.example.com' }), /https/);
});
