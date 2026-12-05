/** Scene descriptions become short keyword searches that photo libraries can match. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stockQueries } from './produce';

test('a long scene description becomes main keywords, then fewer', () => {
  assert.deepEqual(stockQueries('A cute little green turtle sitting by the edge of a calm pond under a starry night'), [
    'green turtle pond starry',
    'green turtle',
    'green',
  ]);
});

test('punctuation, repeats and empty text are handled', () => {
  assert.deepEqual(stockQueries('Lions, lions — roaring!'), ['lions roaring', 'lions']);
  assert.deepEqual(stockQueries(''), []);
  assert.deepEqual(stockQueries('a the of'), []);
});
