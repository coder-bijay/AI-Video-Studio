import { describe, expect, it, vi } from 'vitest';
import { createMediaAdapters } from './factory.js';
import {
  DEFAULT_GEMINI_VIDEO_MODEL,
  GeminiMotionAdapter,
  geminiClipSeconds,
  geminiMotionPrompt,
} from './gemini-video.js';
import { MediaProviderError } from './types.js';

const urlOf = (u: unknown) => (typeof u === 'string' ? u : u instanceof URL ? u.href : '');
const clip = new Uint8Array([0, 0, 0, 32, 102, 116, 121, 112]);
const still = { image: new Uint8Array([137, 80, 78, 71]), mimeType: 'image/png' };

const videoBody = () =>
  new Response(
    JSON.stringify({
      steps: [
        { type: 'user_input', content: [{ type: 'text', text: '…' }] },
        { type: 'thought', content: [{ type: 'thought', text: '…' }] },
        {
          type: 'model_output',
          content: [
            { type: 'video', mime_type: 'video/mp4', data: Buffer.from(clip).toString('base64') },
          ],
        },
      ],
      status: 'completed',
      object: 'interaction',
    }),
  );

describe('GeminiMotionAdapter', () => {
  it('sends the still and the motion as one interaction and returns the clip', async () => {
    const fetchFn = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) => videoBody());
    const a = new GeminiMotionAdapter({ apiKey: 'k', fetchFn });
    const r = await a.animate({ ...still, prompt: 'slow push-in', durationSec: 4.2 });
    expect(r).toMatchObject({ mimeType: 'video/mp4', extension: 'mp4', durationSec: 5 });
    expect([...r.video]).toEqual([...clip]);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(urlOf(url)).toMatch(/\/v1beta\/interactions$/);
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('k');
    const body = JSON.parse(init?.body as string);
    expect(body.model).toBe(DEFAULT_GEMINI_VIDEO_MODEL);
    expect(body.input[0]).toEqual({ type: 'image', data: 'iVBORw==', mime_type: 'image/png' });
    expect(body.input[1].text).toContain('slow push-in');
    expect(body.response_format).toEqual({
      type: 'video',
      aspect_ratio: '9:16',
      duration: '5s',
      resolution: '720p',
    });
    expect(a.provider).toBe('gemini');
  });

  it('keeps clips within the 3 to 15 seconds the model makes', () => {
    expect(geminiClipSeconds(1)).toBe(3);
    expect(geminiClipSeconds(7.01)).toBe(8);
    expect(geminiClipSeconds(40)).toBe(15);
  });

  it('asks for the picture to be kept and nothing borrowed added', () => {
    const p = geminiMotionPrompt('');
    expect(p).toContain('gentle, slow camera movement');
    expect(p).toMatch(/no.*logos/i);
  });

  it('says billing is needed when the key is on the free tier', async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              status: 'FAILED_PRECONDITION',
              message: 'This model is not available on the free tier.',
            },
          }),
          { status: 400 },
        ),
    );
    const a = new GeminiMotionAdapter({ apiKey: 'k', fetchFn });
    const err = await a
      .animate({ ...still, prompt: 'pan', durationSec: 3 })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MediaProviderError);
    expect((err as MediaProviderError).message).toMatch(/billing/);
    expect((err as MediaProviderError).retryable).toBe(false);
  });

  it('treats a busy service as retryable and a bad key as final', async () => {
    const busy = new GeminiMotionAdapter({
      apiKey: 'k',
      fetchFn: vi.fn(async () => new Response('{}', { status: 429 })),
    });
    await expect(busy.animate({ ...still, prompt: 'pan', durationSec: 3 })).rejects.toMatchObject({
      retryable: true,
    });
    const bad = new GeminiMotionAdapter({
      apiKey: 'k',
      fetchFn: vi.fn(async () => new Response('{}', { status: 403 })),
    });
    await expect(bad.animate({ ...still, prompt: 'pan', durationSec: 3 })).rejects.toMatchObject({
      retryable: false,
    });
  });

  it('fails clearly when no video comes back', async () => {
    const a = new GeminiMotionAdapter({
      apiKey: 'k',
      fetchFn: vi.fn(async () => new Response(JSON.stringify({ status: 'completed', steps: [] }))),
    });
    await expect(a.animate({ ...still, prompt: 'pan', durationSec: 3 })).rejects.toThrow(
      /no video/,
    );
  });
});

describe('createMediaAdapters motion', () => {
  it('uses Google video with MOTION_PROVIDER=gemini and the Gemini key', () => {
    const m = createMediaAdapters({
      MOTION_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'k',
      GEMINI_VIDEO_RESOLUTION: '360p',
    }).motion;
    expect(m?.provider).toBe('gemini');
    expect(m?.model).toBe(DEFAULT_GEMINI_VIDEO_MODEL);
  });

  it('offers no AI animation without the key or when not chosen', () => {
    expect(createMediaAdapters({ MOTION_PROVIDER: 'gemini' }).motion).toBeNull();
    expect(createMediaAdapters({ GEMINI_API_KEY: 'k' }).motion).toBeNull();
  });
});
