/** Auto mode AI clips: made from the checked picture, stored only when a still from it passes the same check. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ImageGenUnavailableError, type ImageCheck, type SceneImageBrief, type VideoGenerator } from '@avs/ai-core';
import { makeSceneClip, type AiClipDeps } from './ai-clip';
import type { AiImageRow } from './ai-image';

const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(32)]);
const scene = {
  ownerId: 'u1',
  projectId: 'p1',
  contentItemId: 'ci1',
  scriptVersionId: 'sv1',
  sceneOrder: 1,
  pictureAssetId: 'pic1',
  durationSec: 5,
  motion: 'cubs play',
};
const brief: SceneImageBrief = { topic: 'Lions', contentType: 'FACTUAL', visual: 'Lion cubs', narration: 'Cubs play.', facts: ['Lion cubs play together.'] };

function setup(o: { clip?: Buffer | Error; check?: ImageCheck | Error; duration?: number; existing?: string; inspectFails?: boolean } = {}) {
  const rows: AiImageRow[] = [];
  const requests: { prompt: string; image: { data: Buffer; mimeType: string }; seconds: number }[] = [];
  const checked: Buffer[] = [];
  const generator: VideoGenerator = {
    name: 'gemini',
    model: 'veo-test',
    frameSize: { width: 720, height: 1280 },
    generate: async (req) => {
      requests.push(req);
      if (o.clip instanceof Error) throw o.clip;
      return o.clip ?? MP4;
    },
  };
  const deps: AiClipDeps = {
    generator,
    judge: {
      check: async (img) => {
        checked.push(img);
        if (o.check instanceof Error) throw o.check;
        return o.check ?? { ok: true, reason: 'lion cubs playing' };
      },
    },
    store: { existing: async () => o.existing ?? null, createPending: async (r) => (rows.push(r), 'clip1'), confirm: async () => {} },
    picture: async (id) => ({ data: Buffer.from(`picture:${id}`), mimeType: 'image/png' }),
    fitFrame: async (pic, w, h) => Buffer.from(`${pic.toString()}@${w}x${h}`),
    inspect: async () => {
      if (o.inspectFails) throw new Error('no video stream');
      return { durationSec: o.duration ?? 6, frame: Buffer.from('still') };
    },
    keyFor: (a, b, ext) => `${a}/${b}/c.${ext}`,
    put: async () => {},
  };
  return { deps, rows, requests, checked };
}

test('the clip starts from the fitted, checked picture and a still from it is checked before storing', async () => {
  const t = setup();
  const r = await makeSceneClip(scene, brief, t.deps);
  assert.deepEqual(r, { assetId: 'clip1', generated: 1, reused: false });
  assert.equal(t.requests[0]!.image.data.toString(), 'picture:pic1@720x1280');
  assert.match(t.requests[0]!.prompt, /Motion: cubs play/);
  assert.equal(t.checked[0]!.toString(), 'still');
  const row = t.rows[0]!;
  assert.equal(row.type, 'VIDEO');
  assert.equal(row.mimeType, 'video/mp4');
  assert.equal((row.generation.ai as { fromAssetId: string; kind: string }).fromAssetId, 'pic1');
  assert.equal((row.generation.ai as { kind: string }).kind, 'clip');
});

test('rejected, unplayable, too short or not an MP4: nothing stored, the picture stays', async () => {
  for (const o of [
    { check: { ok: false, reason: 'shows a cartoon lion' } },
    { check: new Error('down') },
    { inspectFails: true },
    { duration: 0.4 },
    { clip: Buffer.from('<html>') },
  ]) {
    const t = setup(o);
    const r = await makeSceneClip(scene, brief, t.deps);
    assert.equal(r.assetId, null, JSON.stringify(o));
    assert.equal(r.generated, 1, 'still counted: it was paid for');
    assert.equal(t.rows.length, 0);
  }
});

test('a generation error gives up quietly; no access is passed up so clips stop', async () => {
  assert.deepEqual(await makeSceneClip(scene, brief, setup({ clip: new Error('timeout') }).deps), { assetId: null, generated: 0, reused: false });
  await assert.rejects(makeSceneClip(scene, brief, setup({ clip: new ImageGenUnavailableError('no billing') }).deps), ImageGenUnavailableError);
});

test('a re-delivered job reuses the clip it already made', async () => {
  const t = setup({ existing: 'old' });
  assert.deepEqual(await makeSceneClip(scene, brief, t.deps), { assetId: 'old', generated: 0, reused: true });
  assert.equal(t.requests.length, 0);
});
