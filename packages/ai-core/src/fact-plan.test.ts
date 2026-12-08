import { test } from 'node:test';
import assert from 'node:assert/strict';
import { factBrief, onSubject, requestedFactCount } from './fact-plan';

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
