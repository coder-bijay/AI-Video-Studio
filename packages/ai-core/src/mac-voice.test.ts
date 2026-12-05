import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTextProvider, createVoiceProvider, parseSayVoices } from './index';

test('parses the macOS voice list and tags the child voice', () => {
  const v = parseSayVoices(
    ['Junior              en_US    # Hello! My name is Junior.', 'Bad News            en_US    # Hello! My name is Bad News.', 'not a voice line'].join('\n'),
  );
  assert.deepEqual(
    v.map((x) => [x.id, x.labels.age ?? null]),
    [
      ['Junior', 'child'],
      ['Bad News', null],
    ],
  );
});

test('voice provider choice: explicit macos, ElevenLabs only with its key, otherwise silent', () => {
  assert.equal(createVoiceProvider({})?.name ?? null, null);
  assert.equal(createVoiceProvider({ VOICE_PROVIDER: 'macos' })?.name, 'macos-say');
  assert.equal(createVoiceProvider({ VOICE_PROVIDER: 'macos' })?.defaultVoiceId, 'Junior');
  assert.equal(createVoiceProvider({ ELEVENLABS_API_KEY: 'k' })?.name, 'elevenlabs');
  assert.throws(() => createVoiceProvider({ VOICE_PROVIDER: 'elevenlabs' }), /needs ELEVENLABS_API_KEY/);
});

test('ollama runs locally without a key', () => {
  const p = createTextProvider({ AI_PROVIDER: 'ollama' });
  assert.equal(p.name, 'ollama');
  assert.equal(p.model, 'llama3.2');
  assert.throws(() => createTextProvider({ AI_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://example.org:11434/v1' }), /https/);
});
