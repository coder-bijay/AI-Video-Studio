/** Auto mode AI pictures: only a picture the check accepts is stored; anything else falls through. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ImageGenUnavailableError, type ImageCheck, type ImageGenerator, type SceneImageBrief } from '@avs/ai-core';
import { makeSceneImage, type AiImageDeps, type AiImageRow } from './ai-image';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const scene = { ownerId: 'u1', projectId: 'p1', contentItemId: 'ci1', scriptVersionId: 'sv1', sceneOrder: 2 };
const brief: SceneImageBrief = {
  topic: 'Lions',
  contentType: 'FACTUAL',
  visual: 'A lion pride under a tree',
  narration: 'Lions live in prides.',
  facts: ['Lions live in groups called prides.'],
};

function setup(opts: { images?: (Buffer | Error)[]; checks?: (ImageCheck | Error)[]; existing?: string | null; scan?: boolean } = {}) {
  const images = [...(opts.images ?? [PNG])];
  const checks = [...(opts.checks ?? [{ ok: true, reason: 'A lion pride.' }])];
  const prompts: string[] = [];
  const rows: AiImageRow[] = [];
  const puts: string[] = [];
  const confirmed: string[] = [];
  const warnings: string[] = [];
  const generator: ImageGenerator = {
    name: 'openai',
    model: 'gpt-image-1',
    generate: async (prompt) => {
      prompts.push(prompt);
      const next = images.shift() ?? PNG;
      if (next instanceof Error) throw next;
      return next;
    },
  };
  const deps: AiImageDeps = {
    generator,
    judge: {
      check: async () => {
        const next = checks.shift() ?? { ok: true, reason: 'ok' };
        if (next instanceof Error) throw next;
        return next;
      },
    },
    store: {
      existing: async () => opts.existing ?? null,
      createPending: async (row) => (rows.push(row), `a${rows.length}`),
      confirm: async (id) => void confirmed.push(id),
    },
    keyFor: (o, p, ext) => `${o}/${p}/x.${ext}`,
    put: async (key) => void puts.push(key),
    ...(opts.scan === false ? { scan: async () => ({ clean: false as const, signature: 'Eicar' }) } : {}),
    warn: (m) => void warnings.push(m),
  };
  return { deps, prompts, rows, puts, confirmed, warnings };
}

test('an accepted picture is stored with its provenance and confirmed', async () => {
  const t = setup();
  const r = await makeSceneImage(scene, brief, t.deps);
  assert.deepEqual(r, { assetId: 'a1', generated: 1, reused: false });
  const row = t.rows[0]!;
  assert.equal(row.mimeType, 'image/png');
  assert.equal(row.provider, 'openai');
  assert.equal(row.model, 'gpt-image-1');
  assert.match(row.prompt, /Lions live in groups called prides/);
  assert.deepEqual((row.generation.ai as { facts: string[] }).facts, brief.facts);
  assert.deepEqual(t.puts, ['u1/p1/x.png']);
  assert.deepEqual(t.confirmed, ['a1']);
});

test('a rejected picture is retried once, told why; a second rejection uses nothing', async () => {
  const t = setup({
    checks: [
      { ok: false, reason: 'does not show the topic: a tiger' },
      { ok: false, reason: 'has text or logos' },
    ],
  });
  const r = await makeSceneImage(scene, brief, t.deps);
  assert.deepEqual(r, { assetId: null, generated: 2, reused: false });
  assert.match(t.prompts[1]!, /rejected because: does not show the topic: a tiger/);
  assert.equal(t.rows.length, 0);
  assert.equal(t.puts.length, 0);
});

test('rejected then accepted: the second picture is used', async () => {
  const t = setup({
    checks: [
      { ok: false, reason: 'a tiger' },
      { ok: true, reason: 'lions' },
    ],
  });
  const r = await makeSceneImage(scene, brief, t.deps);
  assert.equal(r.assetId, 'a1');
  assert.equal(r.generated, 2);
});

test('a picture the check could not look at is never used', async () => {
  const t = setup({ checks: [new Error('status 500')] });
  const r = await makeSceneImage(scene, brief, t.deps);
  assert.equal(r.assetId, null);
  assert.equal(t.rows.length, 0);
});

test('not an image file, or flagged by the scanner: not stored', async () => {
  const notImage = setup({ images: [Buffer.from('<html>nope</html>'), Buffer.from('still no')] });
  assert.equal((await makeSceneImage(scene, brief, notImage.deps)).assetId, null);
  assert.equal(notImage.rows.length, 0);

  const flagged = setup({ scan: false });
  assert.equal((await makeSceneImage(scene, brief, flagged.deps)).assetId, null);
  assert.equal(flagged.rows.length, 0);
});

test('a key without image access stops at once (the caller switches to free photos)', async () => {
  const t = setup({ images: [new ImageGenUnavailableError('no billing')] });
  await assert.rejects(makeSceneImage(scene, brief, t.deps), ImageGenUnavailableError);
});

test('a one-off generation error is retried, then gives up quietly', async () => {
  const t = setup({ images: [new Error('timeout'), new Error('timeout')] });
  const r = await makeSceneImage(scene, brief, t.deps);
  assert.deepEqual(r, { assetId: null, generated: 0, reused: false });
  assert.equal(t.warnings.filter((w) => w === 'AI image failed').length, 2);
});

test('a re-delivered job reuses the picture already made for this scene', async () => {
  const t = setup({ existing: 'old' });
  assert.deepEqual(await makeSceneImage(scene, brief, t.deps), { assetId: 'old', generated: 0, reused: true });
  assert.equal(t.prompts.length, 0);
});
