import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ImageGenUnavailableError, type SceneImageBrief } from './image-gen';
import { createVideoGen, sceneClipPrompt, SoraVideoGenerator, VeoVideoGenerator } from './video-gen';

const brief: SceneImageBrief = { topic: 'Lions', contentType: 'FACTUAL', visual: 'A lion pride under a tree', narration: 'Lions live in prides.', facts: [] };
const frame = { data: Buffer.from('png'), mimeType: 'image/png' };
const noWait = { sleep: async () => {}, intervalMs: 0 };

type Answer = { status: number; body: unknown };
function fakeFetch(answers: Answer[]) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const a = answers.shift() ?? { status: 500, body: {} };
    const body = Buffer.isBuffer(a.body) ? new Uint8Array(a.body) : typeof a.body === 'string' ? a.body : JSON.stringify(a.body);
    return new Response(body, { status: a.status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

test('the clip prompt keeps motion true to life and forbids text, people and copyrighted characters', () => {
  const p = sceneClipPrompt(brief, 'the cubs play');
  assert.match(p, /about Lions/);
  assert.match(p, /Motion: the cubs play/);
  assert.match(p, /true to life/);
  assert.match(p, /no people appear; no copyrighted characters/);
});

test('Veo: starts from the picture in 9:16, polls, downloads only from Google with the key', async () => {
  const base = 'https://generativelanguage.googleapis.com/v1beta';
  const { fn, calls } = fakeFetch([
    { status: 200, body: { name: 'models/veo/operations/op1' } },
    { status: 200, body: { done: false } },
    {
      status: 200,
      body: { done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { uri: `${base}/files/abc:download?alt=media` } }] } } },
    },
    { status: 200, body: Buffer.from('mp4!') },
  ]);
  const g = new VeoVideoGenerator('secret', 'veo-3.0-fast-generate-001', base, fn, noWait);
  const out = await g.generate({ prompt: 'p', image: frame, seconds: 5 });
  assert.equal(out.toString(), 'mp4!');
  assert.equal(calls[0]!.url, `${base}/models/veo-3.0-fast-generate-001:predictLongRunning`);
  const body = JSON.parse(String(calls[0]!.init!.body)) as {
    instances: { image: { bytesBase64Encoded: string } }[];
    parameters: { aspectRatio: string; durationSeconds: number };
  };
  assert.equal(body.instances[0]!.image.bytesBase64Encoded, frame.data.toString('base64'));
  assert.equal(body.parameters.aspectRatio, '9:16');
  assert.equal(body.parameters.durationSeconds, 5);
  assert.equal(calls[1]!.url, `${base}/models/veo/operations/op1`);
  for (const c of calls) assert.doesNotMatch(c.url, /secret/, 'key never in a URL');
});

test('Veo: a clip URI on another host is refused (the key is never sent there)', async () => {
  const { fn, calls } = fakeFetch([
    { status: 200, body: { name: 'operations/op1' } },
    { status: 200, body: { done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { uri: 'https://evil.example/x.mp4' } }] } } } },
  ]);
  const g = new VeoVideoGenerator('secret', 'm', 'https://generativelanguage.googleapis.com/v1beta', fn, noWait);
  await assert.rejects(g.generate({ prompt: 'p', image: frame, seconds: 5 }), /unexpected host/);
  assert.equal(calls.length, 2);
});

test('Veo: no access → unavailable; filtered or failed → ordinary error; too slow → gives up', async () => {
  const base = 'https://generativelanguage.googleapis.com/v1beta';
  const denied = fakeFetch([{ status: 404, body: { error: { message: 'model not found' } } }]);
  await assert.rejects(new VeoVideoGenerator('k', 'm', base, denied.fn, noWait).generate({ prompt: 'p', image: frame, seconds: 5 }), ImageGenUnavailableError);

  const filtered = fakeFetch([
    { status: 200, body: { name: 'operations/op1' } },
    { status: 200, body: { done: true, response: { generateVideoResponse: { raiMediaFilteredReasons: ['x'] } } } },
  ]);
  await assert.rejects(new VeoVideoGenerator('k', 'm', base, filtered.fn, noWait).generate({ prompt: 'p', image: frame, seconds: 5 }), /filtered/);

  const slow = fakeFetch([
    { status: 200, body: { name: 'operations/op1' } },
    { status: 200, body: { done: false } },
  ]);
  await assert.rejects(
    new VeoVideoGenerator('k', 'm', base, slow.fn, { ...noWait, timeoutMs: -1 }).generate({ prompt: 'p', image: frame, seconds: 5 }),
    /too long/,
  );
});

test('Sora: sends the first frame and a 720x1280 size, rounds seconds to 4/8/12, polls, downloads', async () => {
  const { fn, calls } = fakeFetch([
    { status: 200, body: { id: 'video_1', status: 'queued' } },
    { status: 200, body: { status: 'in_progress' } },
    { status: 200, body: { status: 'completed' } },
    { status: 200, body: Buffer.from('mp4') },
  ]);
  const g = new SoraVideoGenerator('k', 'sora-2', 'https://api.openai.com/v1', fn, noWait);
  assert.equal((await g.generate({ prompt: 'p', image: frame, seconds: 6 })).toString(), 'mp4');
  const form = calls[0]!.init!.body as FormData;
  assert.equal(form.get('seconds'), '8');
  assert.equal(form.get('size'), '720x1280');
  assert.ok(form.get('input_reference') instanceof Blob);
  assert.equal(calls[3]!.url, 'https://api.openai.com/v1/videos/video_1/content');

  const failed = fakeFetch([
    { status: 200, body: { id: 'v2' } },
    { status: 200, body: { status: 'failed', error: { message: 'moderation' } } },
  ]);
  await assert.rejects(
    new SoraVideoGenerator('k', 'sora-2', 'https://api.openai.com/v1', failed.fn, noWait).generate({ prompt: 'p', image: frame, seconds: 4 }),
    /moderation/,
  );

  const broke = fakeFetch([{ status: 429, body: { error: { code: 'insufficient_quota' } } }]);
  await assert.rejects(
    new SoraVideoGenerator('k', 'sora-2', 'https://api.openai.com/v1', broke.fn, noWait).generate({ prompt: 'p', image: frame, seconds: 4 }),
    ImageGenUnavailableError,
  );
});

test('createVideoGen follows the picture provider unless set; none or no provider turns it off', () => {
  assert.equal(createVideoGen({ GEMINI_API_KEY: 'g' }, null), null);
  assert.equal(createVideoGen({ GEMINI_API_KEY: 'g' }, 'gemini')!.model, 'veo-3.0-fast-generate-001');
  assert.equal(createVideoGen({ OPENAI_API_KEY: 'o' }, 'openai')!.model, 'sora-2');
  assert.equal(createVideoGen({ VIDEO_PROVIDER: 'none', GEMINI_API_KEY: 'g' }, 'gemini'), null);
  assert.equal(createVideoGen({ VIDEO_PROVIDER: 'gemini', VIDEO_MODEL: 'veo-x', GEMINI_API_KEY: 'g' }, 'openai')!.model, 'veo-x');
  assert.throws(() => createVideoGen({ VIDEO_PROVIDER: 'openai' }, null), /needs OPENAI_API_KEY/);
});
