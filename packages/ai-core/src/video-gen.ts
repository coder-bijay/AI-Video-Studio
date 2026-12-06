/**
 * AI scene clips (auto mode): a few seconds of motion made FROM the scene's already-checked AI
 * picture, so the clip starts from an image that passed the topic, fact and copyright checks.
 * Gemini (Veo, predictLongRunning) or OpenAI (Sora, /videos). Both are paid; a key without access
 * throws ImageGenUnavailableError so auto mode stops asking and keeps the still picture.
 */
import { ImageGenUnavailableError, isUnavailable, type SceneImageBrief } from './image-gen';
import { DEFAULT_OPENAI_BASE_URL, providerBaseUrl } from './provider-url';

export const DEFAULT_GEMINI_VIDEO_MODEL = 'veo-3.0-fast-generate-001';
export const DEFAULT_OPENAI_VIDEO_MODEL = 'sora-2';
const GEMINI_NATIVE_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
export const CLIP_MAX_BYTES = 100 * 1024 * 1024;

export interface ClipRequest {
  prompt: string;
  /** First frame: the scene's checked picture, already sized to `frameSize`. */
  image: { data: Buffer; mimeType: string };
  seconds: number;
}

export interface VideoGenerator {
  readonly name: 'gemini' | 'openai';
  readonly model: string;
  /** Size the first-frame picture must have (Sora needs it to match the output size exactly). */
  readonly frameSize: { width: number; height: number };
  generate(req: ClipRequest): Promise<Buffer>;
}

export interface PollOptions {
  intervalMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The motion prompt for a scene: gentle, true-to-life movement of what the picture already shows. */
export function sceneClipPrompt(b: SceneImageBrief, motion?: string | null): string {
  return [
    `Animate this picture for a short vertical educational video about ${oneLine(b.topic).slice(0, 120)}.`,
    `Scene: ${oneLine(b.visual || b.narration).slice(0, 300)}`,
    motion ? `Motion: ${oneLine(motion).slice(0, 200)}` : 'Motion: slow, natural movement of the subject and a gentle camera move.',
    b.contentType === 'FICTIONAL'
      ? 'Keep the subject and setting exactly as in the picture.'
      : 'Keep it true to life: the subject moves and behaves as it really does; add nothing the picture does not show.',
    'No text, captions, logos or watermarks; no people appear; no copyrighted characters; no music or speech.',
  ].join('\n');
}

async function failure(res: Response, who: string): Promise<never> {
  const text = await res.text().catch(() => '');
  if (isUnavailable(res.status, text)) throw new ImageGenUnavailableError(`${who} video generation is not available for this API key (status ${res.status})`);
  throw new Error(`${who} video request failed with status ${res.status}`);
}

async function readCapped(res: Response): Promise<Buffer> {
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > CLIP_MAX_BYTES) throw new Error('The generated clip is too large');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > CLIP_MAX_BYTES) throw new Error('The generated clip is too large');
  return buf;
}

/** Gemini Veo: start a long-running operation, poll it, download the clip (key only ever sent to Google). */
export class VeoVideoGenerator implements VideoGenerator {
  readonly name = 'gemini' as const;
  readonly frameSize = { width: 720, height: 1280 };
  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly baseUrl = GEMINI_NATIVE_BASE_URL,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly poll: PollOptions = {},
  ) {}

  async generate(req: ClipRequest): Promise<Buffer> {
    const headers = { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey };
    const start = await this.fetchFn(`${this.baseUrl}/models/${encodeURIComponent(this.model)}:predictLongRunning`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        instances: [{ prompt: req.prompt, image: { bytesBase64Encoded: req.image.data.toString('base64'), mimeType: req.image.mimeType } }],
        parameters: { aspectRatio: '9:16', durationSeconds: Math.min(8, Math.max(4, Math.round(req.seconds))) },
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!start.ok) await failure(start, 'gemini');
    const op = (await start.json()) as { name?: string };
    if (!op.name || !/^[\w./-]+$/.test(op.name)) throw new Error('Veo did not return an operation');

    const sleep = this.poll.sleep ?? realSleep;
    const deadline = Date.now() + (this.poll.timeoutMs ?? 8 * 60_000);
    for (;;) {
      await sleep(this.poll.intervalMs ?? 10_000);
      const res = await this.fetchFn(`${this.baseUrl}/${op.name}`, { headers, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) await failure(res, 'gemini');
      const s = (await res.json()) as {
        done?: boolean;
        error?: { message?: string };
        response?: { generateVideoResponse?: { generatedSamples?: { video?: { uri?: string } }[]; raiMediaFilteredReasons?: string[] } };
      };
      if (s.error) throw new Error(`Veo could not make the clip: ${s.error.message ?? 'unknown error'}`);
      if (s.done) {
        const uri = s.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
        if (!uri) throw new Error('Veo finished without a clip (it may have been filtered)');
        // The key is only ever sent back to Google's own API host.
        if (new URL(uri).origin !== new URL(this.baseUrl).origin) throw new Error('Veo returned a clip on an unexpected host');
        const file = await this.fetchFn(uri, { headers: { 'x-goog-api-key': this.apiKey }, signal: AbortSignal.timeout(120_000) });
        if (!file.ok) throw new Error(`Downloading the Veo clip failed with status ${file.status}`);
        return readCapped(file);
      }
      if (Date.now() > deadline) throw new Error('Veo took too long to make the clip');
    }
  }
}

/** OpenAI Sora: create a video job (first frame as input_reference), poll it, download the content. */
export class SoraVideoGenerator implements VideoGenerator {
  readonly name = 'openai' as const;
  readonly frameSize = { width: 720, height: 1280 };
  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly baseUrl = DEFAULT_OPENAI_BASE_URL,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly poll: PollOptions = {},
  ) {}

  async generate(req: ClipRequest): Promise<Buffer> {
    const auth = { authorization: `Bearer ${this.apiKey}` };
    const form = new FormData();
    form.set('model', this.model);
    form.set('prompt', req.prompt);
    // Sora takes 4, 8 or 12 seconds.
    form.set('seconds', String(req.seconds > 8 ? 12 : req.seconds > 4 ? 8 : 4));
    form.set('size', `${this.frameSize.width}x${this.frameSize.height}`);
    form.set('input_reference', new Blob([new Uint8Array(req.image.data)], { type: req.image.mimeType }), `frame.${req.image.mimeType.split('/')[1] ?? 'png'}`);
    const start = await this.fetchFn(`${this.baseUrl}/videos`, { method: 'POST', headers: auth, body: form, signal: AbortSignal.timeout(60_000) });
    if (!start.ok) await failure(start, 'openai');
    const job = (await start.json()) as { id?: string };
    if (!job.id || !/^[\w-]+$/.test(job.id)) throw new Error('Sora did not return a video id');

    const sleep = this.poll.sleep ?? realSleep;
    const deadline = Date.now() + (this.poll.timeoutMs ?? 8 * 60_000);
    for (;;) {
      await sleep(this.poll.intervalMs ?? 10_000);
      const res = await this.fetchFn(`${this.baseUrl}/videos/${job.id}`, { headers: auth, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) await failure(res, 'openai');
      const s = (await res.json()) as { status?: string; error?: { message?: string } };
      if (s.status === 'failed') throw new Error(`Sora could not make the clip: ${s.error?.message ?? 'unknown error'}`);
      if (s.status === 'completed') {
        const file = await this.fetchFn(`${this.baseUrl}/videos/${job.id}/content`, { headers: auth, signal: AbortSignal.timeout(120_000) });
        if (!file.ok) throw new Error(`Downloading the Sora clip failed with status ${file.status}`);
        return readCapped(file);
      }
      if (Date.now() > deadline) throw new Error('Sora took too long to make the clip');
    }
  }
}

export interface VideoGenEnv {
  /** openai | gemini | none. Empty = the same provider as the AI pictures. */
  VIDEO_PROVIDER?: string;
  VIDEO_MODEL?: string;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  GEMINI_API_KEY?: string;
}

/** Null when clips are off; `imageProvider` is the AI picture provider in use (clips animate its pictures). */
export function createVideoGen(env: VideoGenEnv, imageProvider: string | null, fetchFn: typeof fetch = fetch): VideoGenerator | null {
  const kind = (env.VIDEO_PROVIDER || imageProvider || 'none').toLowerCase();
  if (kind === 'none') return null;
  if (kind === 'gemini') {
    if (!env.GEMINI_API_KEY) throw new Error('VIDEO_PROVIDER=gemini needs GEMINI_API_KEY');
    return new VeoVideoGenerator(env.GEMINI_API_KEY, env.VIDEO_MODEL || DEFAULT_GEMINI_VIDEO_MODEL, GEMINI_NATIVE_BASE_URL, fetchFn);
  }
  if (kind === 'openai') {
    if (!env.OPENAI_API_KEY) throw new Error('VIDEO_PROVIDER=openai needs OPENAI_API_KEY');
    const base = providerBaseUrl(env.OPENAI_BASE_URL, DEFAULT_OPENAI_BASE_URL, 'OPENAI_BASE_URL');
    return new SoraVideoGenerator(env.OPENAI_API_KEY, env.VIDEO_MODEL || DEFAULT_OPENAI_VIDEO_MODEL, base, fetchFn);
  }
  throw new Error(`Unknown VIDEO_PROVIDER "${env.VIDEO_PROVIDER}" (use openai, gemini or none)`);
}

