import assert from 'node:assert/strict';
import test from 'node:test';
import { requiredCredits, withCredits } from './credits';

const by = (attribution: string) => ({ generation: { stock: { attribution, attributionRequired: true } } });

test('only attribution-required stock assets produce credits, once each, in order', () => {
  const credits = requiredCredits([
    by('“A” by X, CC BY 2.0'),
    { generation: { stock: { attribution: '“B”, CC0 1.0', attributionRequired: false } } },
    { generation: {} },
    { generation: null },
    by('“C” by Y, CC BY-SA 4.0'),
    by('“A” by X, CC BY 2.0'),
    { generation: { stock: { attribution: 42, attributionRequired: true } } },
  ]);
  assert.deepEqual(credits, ['“A” by X, CC BY 2.0', '“C” by Y, CC BY-SA 4.0']);
});

test('credits are appended as a block, skipping lines the owner already wrote', () => {
  assert.equal(withCredits('A video.', ['L1', 'L2']), 'A video.\n\nCredits:\n- L1\n- L2');
  assert.equal(withCredits('A video.\nThanks to L1', ['L1', 'L2']), 'A video.\nThanks to L1\n\nCredits:\n- L2');
  assert.equal(withCredits('', ['L1']), 'Credits:\n- L1');
  assert.equal(withCredits('Nothing needed', []), 'Nothing needed');
  assert.equal(withCredits('Has L1', ['L1']), 'Has L1');
});
