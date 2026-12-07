import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createImageGen,
  GeminiImageGenerator,
  ImageGenUnavailableError,
  isUnavailable,
  OpenAICompatibleImageGenerator,
  readImageCheck,
  sceneImagePrompt,
  VisionImageJudge,
  type SceneImageBrief,
} from './image-gen';

const brief: SceneImageBrief = {
  topic: 'Lions',
  contentType: 'FACTUAL',
  audience: 'kids 6-9',
  visual: 'A lion pride resting under an acacia tree on the savanna',
  narration: 'Lions live in groups called prides.',
  facts: ['Lions live in groups called prides.'],
  style: 'bright, natural photo',
};

function fakeFetch(answers: { status: number; body: unknown }[]) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fn = (async (url: string, init: { body: string }) => {
    calls.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
    const a = answers.shift() ?? { status: 500, body: {} };
    const text = typeof a.body === 'string' ? a.body : JSON.stringify(a.body);
    return new Response(text, { status: a.status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

test('the prompt is built from the topic, the scene and only its verified facts, with safety rules', () => {
  const p = sceneImagePrompt(brief);
  assert.match(p, /about: Lions/);
  assert.match(p, /acacia tree/);
  assert.match(p, /- Lions live in groups called prides\./);
  assert.match(p, /accurate and true to life/);
  assert.match(p, /no words, letters/);
  assert.match(p, /no real, famous or identifiable people/);
  assert.match(p, /never a copyrighted character/);
  assert.match(p, /bright, natural photo/);
  assert.doesNotMatch(p, /previous attempt/);
  assert.match(sceneImagePrompt(brief, 'shows a tiger'), /rejected because: shows a tiger/);
});

test('a story scene asks for consistency, not real-life accuracy, and lists no facts', () => {
  const p = sceneImagePrompt({ ...brief, contentType: 'FICTIONAL', facts: [] });
  assert.match(p, /invented story scene/);
  assert.doesNotMatch(p, /checked facts/);
});

test('OpenAI: portrait size, no response_format for gpt-image, base64 decoded', async () => {
  const { fn, calls } = fakeFetch([{ status: 200, body: { data: [{ b64_json: Buffer.from('png!').toString('base64') }] } }]);
  const g = new OpenAICompatibleImageGenerator('k', 'gpt-image-1', 'https://api.openai.com/v1', 'openai', fn);
  const out = await g.generate('a lion', 'portrait');
  assert.equal(out.toString(), 'png!');
  assert.equal(calls[0]!.url, 'https://api.openai.com/v1/images/generations');
  assert.equal(calls[0]!.body.size, '1024x1536');
  assert.equal(calls[0]!.body.response_format, undefined);
});

test('OpenAI-compatible non-gpt-image models are asked for base64 and get no OpenAI-only size', async () => {
  const { fn, calls } = fakeFetch([{ status: 200, body: { data: [{ b64_json: 'aGk=' }] } }]);
  const g = new OpenAICompatibleImageGenerator('k', 'imagen-4.0-generate-001', 'https://g.example/v1beta/openai', 'gemini', fn);
  await g.generate('a lion', 'portrait');
  assert.equal(calls[0]!.body.response_format, 'b64_json');
  assert.equal(calls[0]!.body.size, undefined);
});

test('Gemini native: IMAGE answer in 9:16, inline data decoded, key not in the URL', async () => {
  const { fn, calls } = fakeFetch([
    {
      status: 200,
      body: {
        candidates: [{ content: { parts: [{ text: 'here' }, { inlineData: { mimeType: 'image/png', data: Buffer.from('img').toString('base64') } }] } }],
      },
    },
  ]);
  const g = new GeminiImageGenerator('secret', 'gemini-2.5-flash-image', 'https://g.example/v1beta', fn);
  assert.equal((await g.generate('a lion', 'portrait')).toString(), 'img');
  assert.equal(calls[0]!.url, 'https://g.example/v1beta/models/gemini-2.5-flash-image:generateContent');
  assert.doesNotMatch(calls[0]!.url, /secret/);
  const cfg = calls[0]!.body.generationConfig as { responseModalities: string[]; imageConfig: { aspectRatio: string } };
  assert.deepEqual(cfg.responseModalities, ['IMAGE']);
  assert.equal(cfg.imageConfig.aspectRatio, '9:16');

  const quota = fakeFetch([
    { status: 429, body: { error: { status: 'RESOURCE_EXHAUSTED', message: 'limit: 0' } } },
    { status: 429, body: { error: { status: 'RESOURCE_EXHAUSTED', message: 'limit: 0' } } },
  ]);
  await assert.rejects(new GeminiImageGenerator('k', 'm', 'https://g.example/v1beta', quota.fn).generate('x', 'portrait'), ImageGenUnavailableError);
  const empty = fakeFetch([{ status: 200, body: { candidates: [{ content: { parts: [{ text: 'I cannot' }] } }] } }]);
  await assert.rejects(new GeminiImageGenerator('k', 'm', 'https://g.example/v1beta', empty.fn).generate('x', 'portrait'), /without an image/);
});

test('no billing / no quota / no access stops AI images; other failures are one-off errors', async () => {
  // A busy answer is retried once before giving up.
  const quotaBody = { error: { code: 'insufficient_quota', message: 'You exceeded your current quota' } };
  const quota = fakeFetch([
    { status: 429, body: quotaBody },
    { status: 429, body: quotaBody },
  ]);
  const g = new OpenAICompatibleImageGenerator('k', 'gpt-image-1', 'https://api.openai.com/v1', 'openai', quota.fn);
  await assert.rejects(g.generate('x', 'portrait'), ImageGenUnavailableError);
  assert.equal(quota.calls.length, 2);

  const broken = fakeFetch([{ status: 500, body: 'oops' }]);
  const g2 = new OpenAICompatibleImageGenerator('k', 'gpt-image-1', 'https://api.openai.com/v1', 'openai', broken.fn);
  await assert.rejects(g2.generate('x', 'portrait'), (e: Error) => !(e instanceof ImageGenUnavailableError) && /status 500/.test(e.message));

  const refused = fakeFetch([{ status: 200, body: { data: [] } }]);
  const g3 = new OpenAICompatibleImageGenerator('k', 'gpt-image-1', 'https://api.openai.com/v1', 'openai', refused.fn);
  await assert.rejects(g3.generate('x', 'portrait'), /without an image/);
});

test('isUnavailable: auth, billing, unknown model and quota-429 only', () => {
  assert.equal(isUnavailable(401, ''), true);
  assert.equal(isUnavailable(402, ''), true);
  assert.equal(isUnavailable(404, ''), true);
  assert.equal(isUnavailable(429, '{"status":"RESOURCE_EXHAUSTED"}'), true);
  assert.equal(isUnavailable(429, 'slow down'), false);
  assert.equal(isUnavailable(500, 'quota'), false);
});

test('the check passes only an explicit yes on every point', () => {
  const good = {
    matchesTopic: true,
    matchesFacts: true,
    hasTextOrLogos: false,
    hasRealPeople: false,
    copiesProtectedWork: false,
    unsafe: false,
    reason: 'A lion pride.',
  };
  assert.deepEqual(readImageCheck(good), { ok: true, reason: 'A lion pride.' });
  assert.equal(readImageCheck({ ...good, matchesTopic: false, reason: 'It is a tiger' }).ok, false);
  assert.match(readImageCheck({ ...good, matchesTopic: false, reason: 'It is a tiger' }).reason, /does not show the topic: It is a tiger/);
  assert.equal(readImageCheck({ ...good, matchesFacts: false }).ok, false);
  assert.equal(readImageCheck({ ...good, hasTextOrLogos: true }).ok, false);
  assert.equal(readImageCheck({ ...good, hasRealPeople: true }).ok, false);
  assert.match(readImageCheck({ ...good, copiesProtectedWork: true, reason: 'a famous cartoon lion' }).reason, /protected work: a famous cartoon lion/);
  assert.equal(readImageCheck({ ...good, copiesProtectedWork: undefined }).ok, false, 'not answered = not passed');
  assert.equal(readImageCheck({ ...good, unsafe: undefined }).ok, false);
  assert.equal(readImageCheck(null).ok, false);
  assert.equal(readImageCheck('yes').ok, false);
});

test('the judge sends the picture as an image and the facts as fenced data', async () => {
  const reply = {
    matchesTopic: true,
    matchesFacts: true,
    hasTextOrLogos: false,
    hasRealPeople: false,
    copiesProtectedWork: false,
    unsafe: false,
    reason: 'ok',
  };
  const { fn, calls } = fakeFetch([{ status: 200, body: { choices: [{ message: { content: JSON.stringify(reply) } }] } }]);
  const j = new VisionImageJudge('k', 'gpt-4o-mini', 'https://api.openai.com/v1', fn);
  const r = await j.check(Buffer.from('img'), 'image/png', brief);
  assert.equal(r.ok, true);
  const msgs = calls[0]!.body.messages as { content: unknown }[];
  const parts = msgs[1]!.content as { type: string; text?: string; image_url?: { url: string } }[];
  assert.match(parts[0]!.text!, /<untrusted_input>[\s\S]*Lions live in groups called prides/);
  assert.equal(parts[1]!.image_url!.url, `data:image/png;base64,${Buffer.from('img').toString('base64')}`);
});

test('createImageGen: follows the text AI, then the keys; none turns it off', () => {
  assert.equal(createImageGen({}), null);
  assert.equal(createImageGen({ IMAGE_PROVIDER: 'none', OPENAI_API_KEY: 'k' }), null);
  assert.equal(createImageGen({ AI_PROVIDER: 'gemini', OPENAI_API_KEY: 'a', GEMINI_API_KEY: 'b' })!.generator.name, 'gemini');
  assert.equal(createImageGen({ OPENAI_API_KEY: 'a', GEMINI_API_KEY: 'b' })!.generator.name, 'openai');
  assert.equal(createImageGen({ GEMINI_API_KEY: 'b' })!.generator.model, 'gemini-2.5-flash-image');
  assert.equal(createImageGen({ IMAGE_PROVIDER: 'openai', IMAGE_MODEL: 'gpt-image-2', OPENAI_API_KEY: 'a' })!.generator.model, 'gpt-image-2');
  assert.throws(() => createImageGen({ IMAGE_PROVIDER: 'openai' }), /needs OPENAI_API_KEY/);
  assert.throws(() => createImageGen({ IMAGE_PROVIDER: 'dalle' }), /Unknown IMAGE_PROVIDER/);
});
