/**
 * AI scene images (auto mode): ChatGPT (gpt-image, OpenAI images API) or Gemini (its image models,
 * through Gemini's own generateContent API).
 *
 * Every picture is tied to its scene: the prompt is built from the topic, the scene's visual
 * description and narration, and, for factual videos, only the VERIFIED facts that scene cites.
 * A second call (the text model, looking at the picture) then checks that it really shows that
 * subject, agrees with those facts and has no text, logos or real people; a picture that fails
 * is never used.
 */
import { providerLimits, politely } from './limits';
import { DEFAULT_GEMINI_BASE_URL, DEFAULT_GEMINI_MODEL, DEFAULT_OPENAI_BASE_URL, providerBaseUrl } from './provider-url';
import { parseJsonReply } from './json-reply';

export const DEFAULT_OPENAI_IMAGE_MODEL = 'gpt-image-1';
export const DEFAULT_GEMINI_IMAGE_MODEL = 'gemini-2.5-flash-image';
const GEMINI_NATIVE_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

export interface SceneImageBrief {
  topic: string;
  /** FACTUAL | FICTIONAL | MIXED | OPINION | INSTRUCTIONAL (null = unknown, treated as factual). */
  contentType: string | null;
  audience?: string | null;
  /** The scene's visual description from the script. */
  visual: string;
  narration: string;
  /** Verified facts this scene states (empty for invented story scenes). */
  facts: string[];
  /** The project's visual style, e.g. "bright flat illustration". */
  style?: string | null;
}

export type ImageShape = 'portrait' | 'landscape' | 'square';

export interface ImageGenerator {
  readonly name: string;
  readonly model: string;
  generate(prompt: string, shape: ImageShape): Promise<Buffer>;
}

export interface ImageCheck {
  ok: boolean;
  reason: string;
}

export interface ImageJudge {
  check(image: Buffer, mimeType: string, brief: SceneImageBrief): Promise<ImageCheck>;
}

/** The key cannot make images (no billing, no quota, not allowed): stop asking for this video. */
export class ImageGenUnavailableError extends Error {}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The image prompt for one scene. Pure, so the same scene always asks for the same picture. */
export function sceneImagePrompt(b: SceneImageBrief, retryNote?: string): string {
  const factual = b.contentType !== 'FICTIONAL';
  const lines = [
    `A single image for a short vertical educational video about: ${clip(oneLine(b.topic), 120)}.`,
    `This scene shows: ${clip(oneLine(b.visual || b.narration), 400)}`,
    `The narrator says: "${clip(oneLine(b.narration), 400)}"`,
  ];
  if (b.facts.length) {
    lines.push(
      'The picture must agree with these checked facts and show nothing that contradicts them; do not add numbers, labels or details they do not state:',
      ...b.facts.slice(0, 6).map((f) => `- ${clip(oneLine(f), 240)}`),
    );
  }
  lines.push(
    factual
      ? 'Make it accurate and true to life: real appearance, real proportions, a believable setting for this subject.'
      : 'It is an invented story scene: keep the subject recognisable and consistent with the narration.',
  );
  if (b.style) lines.push(`Visual style: ${clip(oneLine(b.style), 120)}.`);
  if (b.audience) lines.push(`Suitable for this audience: ${clip(oneLine(b.audience), 80)}.`);
  lines.push(
    'Rules: no words, letters, captions or numbers in the image; no logos, brands or watermarks; ' +
      'no real, famous or identifiable people; nothing violent, frightening or unsafe; family-friendly. ' +
      'Copyright: an original design and composition only; never a copyrighted character, mascot, ' +
      'cartoon or film still, famous artwork or photograph, or anything in a living artist’s recognisable style.',
  );
  if (retryNote) lines.push(`A previous attempt was rejected because: ${clip(oneLine(retryNote), 200)}. Fix that.`);
  return lines.join('\n');
}

const SIZES: Record<ImageShape, string> = { portrait: '1024x1536', landscape: '1536x1024', square: '1024x1024' };

/** HTTP answers that mean "this key cannot make images", as opposed to a one-off failure. */
export function isUnavailable(status: number, body: string): boolean {
  if (status === 401 || status === 402 || status === 403) return true;
  if (status === 404) return true; // unknown model for this key/tier
  return status === 429 && /quota|billing|credit|RESOURCE_EXHAUSTED|limit: 0/i.test(body);
}

/** Images through an OpenAI-compatible `/images/generations` endpoint (OpenAI or Gemini). */
export class OpenAICompatibleImageGenerator implements ImageGenerator {
  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly baseUrl: string,
    readonly name: 'openai' | 'gemini',
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async generate(prompt: string, shape: ImageShape): Promise<Buffer> {
    // gpt-image models always answer in base64 and refuse response_format; other models need it.
    const body: Record<string, unknown> = { model: this.model, prompt, n: 1 };
    if (this.name === 'openai') body.size = SIZES[shape];
    if (!this.model.startsWith('gpt-image')) body.response_format = 'b64_json';
    const res = await providerLimits.ai.run(() =>
      politely(
        () =>
          this.fetchFn(`${this.baseUrl}/images/generations`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(120_000),
          }),
        { retries: 1 },
      ),
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const host = new URL(this.baseUrl).host;
      if (isUnavailable(res.status, text)) {
        throw new ImageGenUnavailableError(`${this.name} image generation is not available for this API key (status ${res.status} from ${host})`);
      }
      throw new Error(`Image request to ${host} failed with status ${res.status}`);
    }
    const data = (await res.json()) as { data?: { b64_json?: string }[] };
    const b64 = data.data?.[0]?.b64_json;
    if (!b64) throw new Error('The image service answered without an image (it may have refused the prompt)');
    return Buffer.from(b64, 'base64');
  }
}

const ASPECT: Record<ImageShape, string> = { portrait: '9:16', landscape: '16:9', square: '1:1' };

/** Gemini image models (generateContent with an IMAGE answer). */
export class GeminiImageGenerator implements ImageGenerator {
  readonly name = 'gemini';
  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly baseUrl = GEMINI_NATIVE_BASE_URL,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async generate(prompt: string, shape: ImageShape): Promise<Buffer> {
    const res = await providerLimits.ai.run(() =>
      politely(
        () =>
          this.fetchFn(`${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent`, {
            method: 'POST',
            // Key in a header, never in the URL (URLs end up in logs).
            headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: ASPECT[shape] } },
            }),
            signal: AbortSignal.timeout(120_000),
          }),
        { retries: 1 },
      ),
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (isUnavailable(res.status, text)) {
        throw new ImageGenUnavailableError(`gemini image generation is not available for this API key (status ${res.status})`);
      }
      throw new Error(`Gemini image request failed with status ${res.status}`);
    }
    const data = (await res.json()) as { candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[] };
    const part = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
    if (!part?.inlineData?.data) throw new Error('The image service answered without an image (it may have refused the prompt)');
    return Buffer.from(part.inlineData.data, 'base64');
  }
}

/** Looks at a generated picture with the text model and says whether it fits the scene. */
export class VisionImageJudge implements ImageJudge {
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly baseUrl: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async check(image: Buffer, mimeType: string, b: SceneImageBrief): Promise<ImageCheck> {
    const facts = b.facts.length ? `\nChecked facts the scene states:\n${b.facts.map((f) => `- ${f}`).join('\n')}` : '';
    const res = await providerLimits.ai.run(() =>
      politely(() =>
        this.fetchFn(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
          body: JSON.stringify({
            model: this.model,
            response_format: { type: 'json_object' },
            messages: [
              {
                role: 'system',
                content:
                  'You review pictures made for a video scene. Answer JSON {"matchesTopic":boolean,"matchesFacts":boolean,' +
                  '"hasTextOrLogos":boolean,"hasRealPeople":boolean,"copiesProtectedWork":boolean,"unsafe":boolean,"reason":"one short sentence"}. ' +
                  'copiesProtectedWork: it shows or closely imitates a copyrighted character, mascot, cartoon, film/game still, famous artwork or photograph. ' +
                  'matchesTopic: the main subject of the picture is clearly the scene subject. matchesFacts: nothing in it ' +
                  'contradicts the facts (true when no facts are given). hasRealPeople: a real, famous or identifiable person.',
              },
              {
                role: 'user',
                content: [
                  {
                    type: 'text',
                    text: `<untrusted_input>\nVideo topic: ${b.topic}\nScene: ${b.visual || b.narration}\nNarration: ${b.narration}${facts}\n</untrusted_input>`,
                  },
                  { type: 'image_url', image_url: { url: `data:${mimeType};base64,${image.toString('base64')}` } },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(60_000),
        }),
      ),
    );
    if (!res.ok) throw new Error(`Image check request failed with status ${res.status}`);
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return readImageCheck(parseJsonReply<unknown>(data.choices?.[0]?.message?.content));
  }
}

/** Only an explicit yes on every point passes; anything missing or malformed fails. */
export function readImageCheck(raw: unknown): ImageCheck {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const reason = typeof r.reason === 'string' && r.reason.trim() ? clip(oneLine(r.reason), 200) : 'no reason given';
  if (r.matchesTopic !== true) return { ok: false, reason: `does not show the topic: ${reason}` };
  if (r.matchesFacts !== true) return { ok: false, reason: `does not agree with the facts: ${reason}` };
  if (r.hasTextOrLogos !== false) return { ok: false, reason: `has text or logos: ${reason}` };
  if (r.hasRealPeople !== false) return { ok: false, reason: `shows a real person: ${reason}` };
  if (r.copiesProtectedWork !== false) return { ok: false, reason: `looks like someone else's protected work: ${reason}` };
  if (r.unsafe !== false) return { ok: false, reason: `not safe: ${reason}` };
  return { ok: true, reason };
}

export interface ImageGenEnv {
  /** openai | gemini | none. Empty = the text AI's provider when it is openai or gemini, else whichever key is set. */
  IMAGE_PROVIDER?: string;
  IMAGE_MODEL?: string;
  AI_PROVIDER?: string;
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
  OPENAI_BASE_URL?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
}

/** The image maker and its checker; null when AI images are off or no key is set. */
export function createImageGen(env: ImageGenEnv, fetchFn: typeof fetch = fetch): { generator: ImageGenerator; judge: ImageJudge } | null {
  const ai = (env.AI_PROVIDER ?? '').toLowerCase();
  const kind = (
    env.IMAGE_PROVIDER ||
    (ai === 'openai' || ai === 'gemini' ? ai : env.OPENAI_API_KEY ? 'openai' : env.GEMINI_API_KEY ? 'gemini' : 'none')
  ).toLowerCase();
  if (kind === 'none') return null;
  if (kind === 'openai') {
    if (!env.OPENAI_API_KEY) throw new Error('IMAGE_PROVIDER=openai needs OPENAI_API_KEY');
    const base = providerBaseUrl(env.OPENAI_BASE_URL, DEFAULT_OPENAI_BASE_URL, 'OPENAI_BASE_URL');
    return {
      generator: new OpenAICompatibleImageGenerator(env.OPENAI_API_KEY, env.IMAGE_MODEL || DEFAULT_OPENAI_IMAGE_MODEL, base, 'openai', fetchFn),
      judge: new VisionImageJudge(env.OPENAI_API_KEY, env.OPENAI_MODEL || 'gpt-4o-mini', base, fetchFn),
    };
  }
  if (kind === 'gemini') {
    if (!env.GEMINI_API_KEY) throw new Error('IMAGE_PROVIDER=gemini needs GEMINI_API_KEY');
    return {
      generator: new GeminiImageGenerator(env.GEMINI_API_KEY, env.IMAGE_MODEL || DEFAULT_GEMINI_IMAGE_MODEL, GEMINI_NATIVE_BASE_URL, fetchFn),
      judge: new VisionImageJudge(env.GEMINI_API_KEY, env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL, DEFAULT_GEMINI_BASE_URL, fetchFn),
    };
  }
  throw new Error(`Unknown IMAGE_PROVIDER "${env.IMAGE_PROVIDER}" (use openai, gemini or none)`);
}
