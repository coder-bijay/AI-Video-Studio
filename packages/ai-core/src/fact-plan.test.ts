import { test } from 'node:test';
import assert from 'node:assert/strict';
import { factBrief, keyFacts, KEY_FACT_LIMIT, onSubject, requestedFactCount } from './fact-plan';

test('requestedFactCount reads the count the prompt asks for', () => {
  assert.equal(requestedFactCount('5 surprising facts about how cats see at night'), 5);
  assert.equal(requestedFactCount('Top ten reasons owls are amazing'), 10);
  assert.equal(requestedFactCount('three fun things about bees for kids'), 3);
  assert.equal(requestedFactCount('Why is the sky blue?'), null);
  assert.equal(requestedFactCount('A 60 second video about lions'), null);
  assert.equal(requestedFactCount('100 facts about everything'), null);
});

test('factBrief follows the request: count, stated facts, own script', () => {
  assert.match(factBrief('5 facts about owls'), /asks for 5\. Return 7/);
  assert.match(factBrief('Owls can turn their heads 270 degrees. Make a video.'), /request itself states/);
  const own = factBrief('Lions live in Africa.', { ownScript: true });
  assert.match(own, /own finished script/);
  assert.doesNotMatch(own, /Return \d+/);
});

test('onSubject keeps searches on the subject', () => {
  assert.equal(onSubject('They live in groups called prides', 'lions'), 'lions live in groups called prides');
  assert.equal(onSubject('top speed', 'jaguar animal'), 'jaguar animal top speed');
  assert.equal(onSubject('Lions sleep 20 hours', 'lions for kids'), 'Lions sleep 20 hours');
  assert.equal(onSubject('jaguar top speed km/h', 'jaguars'), 'jaguar top speed km/h');
  assert.equal(onSubject('anything', ''), 'anything');
});

test('key facts only: the brief asks for the key figures, at most the limit, instead of every sentence', () => {
  const b = factBrief('KTM 250 Adventure full review script…', { ownScript: true, keyFactsOnly: true });
  assert.match(b, /only the key figures/);
  assert.match(b, new RegExp(`at most ${KEY_FACT_LIMIT} claims`));
  assert.doesNotMatch(b, /Extract every factual statement/);
  assert.doesNotMatch(factBrief('a script', { ownScript: true }), /only the key figures/, 'off by default');
});

test('keyFacts keeps figures first and never more than the limit', () => {
  const claims = [
    'KTM 250 Adventure has rally-inspired styling',
    'KTM 250 Adventure has a 249.07 cc engine',
    'KTM 250 Adventure makes 31 PS',
    ...Array.from({ length: 10 }, (_, i) => `KTM 250 Adventure spec ${i + 1}`),
  ].map((text) => ({ text }));
  const kept = keyFacts(claims, 'KTM 250 Adventure');
  assert.equal(kept.length, KEY_FACT_LIMIT);
  assert.equal(kept[0]!.text, 'KTM 250 Adventure has a 249.07 cc engine');
  assert.ok(!kept.some((c) => c.text.includes('styling')), 'a description without a figure goes when figures fill the limit');
  assert.deepEqual(keyFacts([{ text: 'No figures here' }]), [{ text: 'No figures here' }]);
  // The subject's own number is not a figure: a description stays behind real figures.
  assert.deepEqual(
    keyFacts([{ text: 'KTM 250 Adventure looks aggressive' }, { text: 'KTM 250 Adventure weighs 177 kg' }], 'KTM 250 Adventure').map((c) => c.text),
    ['KTM 250 Adventure weighs 177 kg', 'KTM 250 Adventure looks aggressive'],
  );
});
