import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeMedia } from './place-media';

const scene = (assetId: string | null = null) => ({ order: 1, mode: 'TEMPLATE_MOTION', assetId });

test('media goes onto scenes in order; extra scenes keep template motion', () => {
  const out = placeMedia([scene(), scene(), scene()], ['a', 'b']);
  assert.deepEqual(
    out.map((s) => [s.assetId, s.mode]),
    [
      ['a', 'USER_ASSET'],
      ['b', 'USER_ASSET'],
      [null, 'TEMPLATE_MOTION'],
    ],
  );
});

test('scenes that already have a visual keep it; duplicates and extra media are ignored', () => {
  const input = [scene('x'), scene(), scene()];
  const out = placeMedia(input, ['a', 'a', 'b', 'c']);
  assert.deepEqual(
    out.map((s) => s.assetId),
    ['x', 'a', 'b'],
  );
  assert.equal(input[1]!.assetId, null, 'input untouched');
});

test('no media changes nothing', () => {
  assert.deepEqual(placeMedia([scene()], []), [scene()]);
});
