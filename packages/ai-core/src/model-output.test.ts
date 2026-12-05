import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClassificationReplySchema, EvidenceReplySchema, parseClaimsReply } from './model-output';

test('loose classification replies are normalised to the enums the database accepts', () => {
  const c = ClassificationReplySchema('Lions for kids').parse({
    contentType: 'factual',
    category: 'Animals & Nature',
    language: 'English',
    timeSensitive: 'false',
    riskLevel: 'low',
  });
  assert.equal(c.contentType, 'FACTUAL');
  assert.equal(c.category, 'ANIMALS_NATURE');
  assert.equal(c.language, 'en');
  assert.equal(c.timeSensitive, false);
  assert.equal(c.riskLevel, 'LOW');
  assert.equal(c.topic, 'Lions for kids');
});

test('unknown values fall back to the stricter choice', () => {
  const c = ClassificationReplySchema('x').parse({ contentType: 'documentary', category: 'zoology', riskLevel: 'unclear' });
  assert.equal(c.contentType, 'FACTUAL');
  assert.equal(c.category, 'OTHER');
  assert.equal(c.riskLevel, 'MEDIUM');
  assert.equal(EvidenceReplySchema.parse({ relation: 'probably supports' }).relation, 'CONTEXT');
  assert.equal(EvidenceReplySchema.parse({ relation: 'SUPPORT' }).relation, 'SUPPORTS');
  assert.equal(EvidenceReplySchema.parse({ relation: 'contradict' }).relation, 'CONTRADICTS');
  assert.equal(EvidenceReplySchema.parse({ relation: 'Supports' }).relation, 'SUPPORTS');
});

test('claims: strings and partial objects become mandatory factual claims; junk is dropped', () => {
  const claims = parseClaimsReply({ claims: ['Lions live in prides', { text: 'Lions roar', type: 'fact' }, { text: '' }, 42] });
  assert.deepEqual(
    claims.map((c) => [c.text, c.type, c.mandatory]),
    [
      ['Lions live in prides', 'FACTUAL', true],
      ['Lions roar', 'FACTUAL', true],
    ],
  );
  assert.throws(() => parseClaimsReply({ claims: [{ nope: 1 }] }), /no usable facts/);
  assert.deepEqual(parseClaimsReply({}), []);
});

test('narration needs the ElevenLabs key', async () => {
  const { createVoiceProvider } = await import('./index');
  assert.equal(createVoiceProvider({}), null);
  assert.equal(createVoiceProvider({ ELEVENLABS_API_KEY: 'k' })?.name, 'elevenlabs');
});
