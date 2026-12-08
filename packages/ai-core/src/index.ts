import { ClassificationReplySchema, EvidenceReplySchema, parseClaimsReply, parseSuggestedPages } from './model-output';
import { parseJsonReply } from './json-reply';
import { claudeJsonCall, DEFAULT_CLAUDE_MODEL, type JsonCall } from './claude';
import { FailoverTextProvider } from './failover';
import {
  DEFAULT_ELEVENLABS_BASE_URL,
  DEFAULT_ELEVENLABS_MODEL,
  DEFAULT_GEMINI_BASE_URL,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_OPENAI_BASE_URL,
  providerBaseUrl,
} from './provider-url';
import { z } from 'zod';
import {
  ContentCategory,
  LANGUAGES,
  languageName,
  type ClaimType,
  type ContentType,
  type EvidenceRelation,
  type Language,
  type RiskLevel,
  type SourceType,
  type StructuredScript,
} from '@avs/shared-types';
import { factBrief, onSubject, type FactBriefOptions } from './fact-plan';
import { isKidsVoice, type LibraryVoice, type VoiceOption } from './voice';

/* ------------------------------------------------------------------ */
/* Provider contracts (spec: provider adapters must be replaceable)   */
/* ------------------------------------------------------------------ */

export interface Classification {
  contentType: ContentType;
  category: ContentCategory;
  audience: string;
  language: Language;
  timeSensitive: boolean;
  riskLevel: RiskLevel;
  topic: string;
  needsClarification: boolean;
}

export interface ExtractedClaim {
  text: string;
  type: ClaimType;
  mandatory: boolean;
  riskLevel: RiskLevel;
  timeSensitive: boolean;
}

export interface FoundSource {
  url: string;
  title: string;
  publisher: string;
  author?: string;
  publishedAt?: string;
  type: SourceType;
  excerpt: string;
  /** The provider's excerpt is already clean article text: keep it rather than scraping the page. */
  excerptComplete?: boolean;
  /** The provider already opened this page (it loaded): no second fetch needed. */
  retrieved?: boolean;
}

/** A page the writing AI thinks states the facts; only a candidate until it is opened. */
export interface SuggestedPage {
  url: string;
  title: string;
}

export interface EvidenceJudgement {
  relation: EvidenceRelation;
  summary: string;
  locator?: string;
}

export interface ScriptRequest {
  prompt: string;
  topic: string;
  language: Language;
  audience: string;
  tone: string;
  targetDurationSec: number;
  verifiedClaims: { id: string; text: string }[];
  rules: string[];
}

export interface TextAIProvider {
  readonly name: string;
  readonly model: string;
  classify(prompt: string, projectContext: string): Promise<Classification>;
  /** Facts the request would state, following the request (count asked for, facts it states, own script). */
  extractClaims(prompt: string, classification: Classification, opts?: FactBriefOptions): Promise<ExtractedClaim[]>;
  /** Search queries for the claims, each kept on the request's subject (`topic`). */
  planResearch(claims: ExtractedClaim[], topic?: string): Promise<string[]>;
  /** Candidate source pages for a query. Never evidence by itself: each page is opened and judged. */
  suggestSources(query: string): Promise<SuggestedPage[]>;
  /** `topic` names the subject, so a page about something else with the same name is not evidence. */
  judgeEvidence(claim: string, source: FoundSource, topic?: string): Promise<EvidenceJudgement>;
  generateScript(req: ScriptRequest): Promise<StructuredScript>;
}

export interface SearchProvider {
  readonly name: string;
  search(query: string): Promise<FoundSource[]>;
}

export interface VoiceProvider {
  readonly name: string;
  readonly model: string;
  synthesize(text: string, opts: { voiceId: string; language: Language; pace?: number }): Promise<Buffer>;
  listVoices(): Promise<VoiceOption[]>;
  /** Kids' voices in the provider's shared library for a language (free to use), when it has one. */
  findKidsVoices?(language: string): Promise<LibraryVoice[]>;
  /** Adds a library voice to the account; returns the id to narrate with. */
  addLibraryVoice?(ownerPublicId: string, voiceId: string, name: string): Promise<string>;
}

export interface ImageProvider {
  readonly name: string;
  generate(prompt: string, opts: { width: number; height: number }): Promise<Buffer>;
}

/* ------------------------------------------------------------------ */
/* Script schema for validating model output                          */
/* ------------------------------------------------------------------ */

export const StructuredScriptSchema = z.object({
  title: z.string(),
  /** A short, warm hello to the viewers; spoken at the start of scene 1. */
  greeting: z.string().default(''),
  hook: z.string(),
  intro: z.string().default(''),
  keyPoints: z.array(z.string()).default([]),
  scenes: z.array(
    z.object({
      order: z.number().int(),
      durationSec: z.number().positive(),
      narration: z.string(),
      onScreenText: z.string().optional(),
      visualPrompt: z.string().optional(),
      motionPrompt: z.string().optional(),
      transition: z.string().optional(),
      // Models often write "image" or "Animated text"; unknown modes become plain animated text.
      mode: z
        .preprocess(
          (v) =>
            typeof v === 'string'
              ? v
                  .trim()
                  .toUpperCase()
                  .replace(/[^A-Z]+/g, '_')
              : v,
          z.enum(['AI_IMAGE', 'AI_ANIMATION', 'TEMPLATE_MOTION', 'USER_ASSET']),
        )
        .catch('TEMPLATE_MOTION'),
      // Missing = the scene cites nothing (it may then state no facts; the editor and worker check citations).
      claimIds: z.array(z.string()).default([]),
    }),
  ),
  cta: z.string().default(''),
  ending: z.string().default(''),
  /** Owner's own script only: sentences taken out because no source backed them (shown at the final review). */
  changes: z.array(z.object({ scene: z.number().int(), removed: z.string(), reason: z.string() })).default([]),
  metadata: z.object({
    description: z.string(),
    caption: z.string(),
    hashtags: z.array(z.string()),
    thumbnailText: z.string(),
  }),
});

/* ------------------------------------------------------------------ */
/* OpenAI adapter (JSON mode via fetch — no SDK lock-in)              */
/* ------------------------------------------------------------------ */

/** Any OpenAI-compatible chat-completions API: OpenAI by default, or Gemini's OpenAI endpoint. */
/**
 * Free tiers limit requests per minute and research makes many small calls (each fact against each
 * source), so a busy answer waits out the minute (5, 10, 20, 40, 60 s) instead of failing the job.
 */
/** A plain reason for a failed text AI call; a used-up daily allowance says so instead of a bare status. */
export async function textAiError(res: { status: number; text(): Promise<string> }, host: string): Promise<string> {
  if (res.status === 429) {
    const body = await res.text().catch(() => '');
    if (/PerDay/i.test(body)) {
      const s = Number(/"retryDelay":\s*"(\d+)s"/.exec(body)?.[1]);
      const hours = Number.isFinite(s) && s > 0 ? ` It resets in about ${Math.max(1, Math.round(s / 3600))} hour${Math.round(s / 3600) === 1 ? '' : 's'}.` : '';
      return `The text AI's free daily limit is used up.${hours} Add billing to the AI account or try again later.`;
    }
    if (/insufficient_quota/i.test(body)) return `Text AI request to ${host} failed with status 429: the account has no credits left`;
  }
  return `Text AI request to ${host} failed with status ${res.status}`;
}

export const TEXT_RETRY = { retries: 5, baseDelayMs: 5_000, maxWaitMs: 60_000 } as const;
/** With another AI to fall back on, a busy one is not waited for long. */
export const TEXT_RETRY_CHAINED = { retries: 1, baseDelayMs: 2_000, maxWaitMs: 5_000 } as const;

/** Any OpenAI-compatible chat-completions API: OpenAI by default, or Gemini's OpenAI endpoint. */
export function openAiJsonCall(apiKey: string, model: string, baseUrl = DEFAULT_OPENAI_BASE_URL, retry: RetryOptions = TEXT_RETRY): JsonCall {
  return async (system, user) => {
    const res = await politely(
      () =>
        fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: model,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: system },
              // User prompts and web content are untrusted data, fenced as such.
              { role: 'user', content: `<untrusted_input>\n${user}\n</untrusted_input>` },
            ],
          }),
        }),
      retry,
    );
    if (!res.ok) throw new Error(await textAiError(res, new URL(baseUrl).host));
    const data = (await res.json()) as { choices: { message: { content: string } }[] };
    return data.choices[0]?.message.content;
  };
}

/**
 * The app's prompts, for any AI that answers a system + user prompt with JSON text. The transport
 * (OpenAI-compatible HTTP, Claude's SDK) is passed in.
 */
export class JsonTextProvider implements TextAIProvider {
  constructor(
    readonly name: string,
    readonly model: string,
    private readonly call: JsonCall,
  ) {}

  private async json<T>(system: string, user: string): Promise<T> {
    return parseJsonReply<T>(await providerLimits.aiFor(`${this.name}/${this.model}`).run(() => this.call(system, user)));
  }

  async classify(prompt: string, projectContext: string): Promise<Classification> {
    const raw = await this.json<unknown>(
      'Classify the video request. Return JSON with contentType (FACTUAL|FICTIONAL|MIXED|OPINION|INSTRUCTIONAL), ' +
        `category (${Object.keys(ContentCategory).join('|')}), audience, language (ISO 639-1 code of the language the video should be in, e.g. en, ne, hi, es), timeSensitive (true|false), ` +
        'riskLevel (LOW|MEDIUM|HIGH), topic (a short title), needsClarification (true|false).',
      `Project context: ${projectContext}\nRequest: ${prompt}`,
    );
    return ClassificationReplySchema(prompt).parse(raw);
  }

  async extractClaims(prompt: string, c: Classification, opts: FactBriefOptions = {}) {
    const raw = await this.json<unknown>(
      'Extract atomic claims a short video on this request would assert. Mark invented story events as CREATIVE. ' +
        factBrief(prompt, opts) +
        ' Set "mandatory" true for facts the request itself states or explicitly asks for. ' +
        'Return {"claims":[{"text":string,"type":"FACTUAL|CREATIVE|OPINION|INSTRUCTIONAL","mandatory":boolean,' +
        '"riskLevel":"LOW|MEDIUM|HIGH","timeSensitive":boolean}]}. Never invent facts or sources.',
      `Classification: ${JSON.stringify(c)}\nRequest: ${prompt}`,
    );
    return parseClaimsReply(raw);
  }

  async planResearch(claims: ExtractedClaim[], topic = '') {
    const r = await this.json<{ queries: string[] }>(
      'Write web search queries that would find primary/official/scientific sources for these claims. ' +
        (topic ? `Every query is about "${topic}": name that subject in each query so it cannot match something else with the same name. ` : '') +
        'About one query per claim. Return {"queries":[]}.',
      claims.map((c) => c.text).join('\n'),
    );
    return (r.queries ?? []).map((q) => (topic ? onSubject(q, topic) : q));
  }

  async suggestSources(query: string) {
    const raw = await this.json<unknown>(
      'You help a fact-checker find real web pages to open. For the search query, list up to 5 specific pages ' +
        '(full https URLs) from reliable publishers: encyclopedias, government agencies, universities, museums, ' +
        'scientific journals, established news or official sites, that state the facts directly. ' +
        'Only list pages you are confident exist at that exact URL; never guess or invent one. ' +
        'Return {"sources":[{"url":"","title":""}]}.',
      query,
    );
    return parseSuggestedPages(raw);
  }

  async judgeEvidence(claim: string, source: FoundSource, topic = ''): Promise<EvidenceJudgement> {
    const raw = await this.json<unknown>(
      'Decide whether the source excerpt SUPPORTS the claim, CONTRADICTS it, or only gives CONTEXT. ' +
        'SUPPORTS only when the excerpt itself states the claim. ' +
        (topic ? `The video is about "${topic}": a page about a different thing with the same name is only CONTEXT. ` : '') +
        'Return {"relation":"SUPPORTS"|"CONTRADICTS"|"CONTEXT","summary":"one sentence, your own words","locator":"section or heading"}.',
      `${topic ? `Topic: ${topic}\n` : ''}Claim: ${claim}\nSource: ${source.title} (${source.publisher})\nExcerpt: ${source.excerpt}`,
    );
    return EvidenceReplySchema.parse(raw);
  }

  async generateScript(req: ScriptRequest) {
    const raw = await this.json<unknown>(
      'Write a structured short-form vertical video script as JSON {title,greeting,hook,intro,keyPoints,scenes[{order,durationSec,' +
        'narration,onScreenText,visualPrompt,motionPrompt,transition,mode (AI_IMAGE|AI_ANIMATION|TEMPLATE_MOTION|USER_ASSET),claimIds}],' +
        'cta,ending,metadata{description,caption,' +
        'hashtags,thumbnailText}}. Only assert facts from the verified claim list and cite their ids in claimIds. ' +
        'Scene durationSec values must add up to targetDurationSec; write about 2.5 spoken words per second of narration. ' +
        'metadata.hashtags: 8-15 relevant hashtags, each starting with #, mixing a few broad ones with specific ones for the topic. ' +
        'greeting: a short, warm hello to the viewers that suits the audience (for example "Hi friends!" for kids). ' +
        'ending: a short friendly sign-off that thanks the viewers and invites them to follow for more. ' +
        "The first scene's narration must START with the greeting word for word, and the last scene's narration must END with the ending word for word; " +
        'count both in the word budget. ' +
        `Write every spoken and on-screen word (title, hook, narration, onScreenText, cta, ending, metadata) in ${languageName(req.language)}, ` +
        'natural and conversational as a native speaker would say it aloud.',
      JSON.stringify(req),
    );
    return withGreetingAndEnding(StructuredScriptSchema.parse(raw));
  }
}

/** OpenAI (or any OpenAI-compatible API, such as Gemini's) with the app's prompts. */
export class OpenAITextProvider extends JsonTextProvider {
  constructor(apiKey: string, model: string, baseUrl = DEFAULT_OPENAI_BASE_URL, name = 'openai', retry: RetryOptions = TEXT_RETRY) {
    super(name, model, openAiJsonCall(apiKey, model, baseUrl, retry));
  }
}

/** Plain words only, for "is this line already said?" checks across languages. */
const spokenKey = (t: string) =>
  t
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Every video opens with its greeting and closes with its sign-off: when the model forgot to say
 * them in the first or last scene's narration, they are added there (never twice).
 */
export function withGreetingAndEnding<T extends { greeting?: string; ending?: string; scenes: { narration: string }[] }>(script: T): T {
  const scenes = script.scenes.map((s) => ({ ...s }));
  const first = scenes[0];
  const last = scenes[scenes.length - 1];
  const greeting = (script.greeting ?? '').trim();
  const ending = (script.ending ?? '').trim();
  if (first && greeting && !spokenKey(first.narration).includes(spokenKey(greeting))) first.narration = `${greeting} ${first.narration}`.trim();
  if (last && ending && !spokenKey(last.narration).includes(spokenKey(ending))) last.narration = `${last.narration} ${ending}`.trim();
  return { ...script, scenes };
}

/* ------------------------------------------------------------------ */
/* Mock providers: let the whole pipeline run locally without keys    */
/* ------------------------------------------------------------------ */

export class MockTextProvider implements TextAIProvider {
  readonly name = 'mock';
  readonly model = 'mock-1';

  async classify(prompt: string): Promise<Classification> {
    const p = prompt.toLowerCase();
    const fictional = /(story|fairy|fantasy|bedtime|once upon)/.test(p);
    const kids = /(kid|child|children)/.test(p);
    return {
      contentType: fictional ? (/(fact|real)/.test(p) ? 'MIXED' : 'FICTIONAL') : /(how to|tutorial)/.test(p) ? 'INSTRUCTIONAL' : 'FACTUAL',
      category: fictional ? 'FICTION_STORYTELLING' : kids ? 'CHILDRENS_EDUCATION' : /(cat|dog|animal)/.test(p) ? 'ANIMALS_NATURE' : 'OTHER',
      audience: kids ? 'children 6-9' : 'general',
      language: LANGUAGES.find((l) => l.code !== 'en' && new RegExp(`\\b${l.name.toLowerCase().split(' (')[0]}\\b`, 'u').test(p))?.code ?? 'en',
      timeSensitive: /(price|latest|202\d|new)/.test(p),
      riskLevel: /(health|medical|price)/.test(p) ? 'HIGH' : 'LOW',
      topic: prompt.slice(0, 80),
      needsClarification: prompt.trim().length < 8,
    };
  }

  async extractClaims(prompt: string, c: Classification): Promise<ExtractedClaim[]> {
    if (c.contentType === 'FICTIONAL') {
      return [{ text: `Story premise: ${c.topic}`, type: 'CREATIVE', mandatory: false, riskLevel: 'LOW', timeSensitive: false }];
    }
    return [1, 2, 3].map((i) => ({
      // Deliberately reads as a placeholder: without an AI key nothing real can be said about the topic.
      text: `Placeholder fact ${i} about ${c.topic}`,
      type: 'FACTUAL' as const,
      mandatory: true,
      riskLevel: c.riskLevel,
      timeSensitive: c.timeSensitive,
    }));
  }

  async planResearch(claims: ExtractedClaim[], topic = '') {
    return claims.filter((c) => c.type !== 'CREATIVE').map((c) => (topic ? onSubject(c.text, topic) : c.text));
  }

  /** The demo provider knows no real pages, so it suggests none (sources are never invented). */
  async suggestSources(): Promise<SuggestedPage[]> {
    return [];
  }

  async judgeEvidence(): Promise<EvidenceJudgement> {
    return { relation: 'CONTEXT', summary: 'Mock provider: evidence must be reviewed by a human.' };
  }

  async generateScript(req: ScriptRequest): Promise<StructuredScript> {
    const per = Math.max(5, Math.round(req.targetDurationSec / Math.max(1, req.verifiedClaims.length + 2)));
    const facts = req.verifiedClaims.map((c, i) => ({
      order: i + 2,
      durationSec: per,
      narration: c.text,
      onScreenText: c.text.slice(0, 40),
      visualPrompt: `Illustration of: ${c.text}`,
      mode: 'AI_IMAGE' as const,
      transition: 'crossfade',
      claimIds: [c.id],
    }));
    return withGreetingAndEnding<StructuredScript>({
      title: req.topic,
      greeting: 'Hi friends!',
      hook: `Did you know this about ${req.topic}?`,
      intro: `Here's a quick look at ${req.topic}.`,
      keyPoints: req.verifiedClaims.map((c) => c.text),
      scenes: [
        { order: 1, durationSec: per, narration: `Did you know this about ${req.topic}?`, mode: 'TEMPLATE_MOTION', claimIds: [], onScreenText: req.topic },
        ...facts,
        { order: facts.length + 2, durationSec: per, narration: 'Follow for more!', mode: 'TEMPLATE_MOTION', claimIds: [], onScreenText: 'Follow for more' },
      ],
      cta: 'Follow for more!',
      ending: 'Thanks for watching.',
      metadata: { description: req.topic, caption: req.topic, hashtags: ['#shorts'], thumbnailText: req.topic.slice(0, 30) },
    });
  }
}

export class ElevenLabsVoiceProvider implements VoiceProvider {
  readonly name = 'elevenlabs';
  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly timeoutMs = 60_000,
    private readonly baseUrl = DEFAULT_ELEVENLABS_BASE_URL,
  ) {}

  async synthesize(text: string, opts: { voiceId: string; language: Language; pace?: number }) {
    const res = await providerLimits.voice.run(() =>
      politely(() =>
        fetch(`${this.baseUrl}/text-to-speech/${encodeURIComponent(opts.voiceId)}`, {
          method: 'POST',
          headers: { 'xi-api-key': this.apiKey, 'content-type': 'application/json', accept: 'audio/mpeg' },
          body: JSON.stringify({
            text,
            model_id: this.model,
            language_code: opts.language,
            ...(opts.pace !== undefined && opts.pace !== 1 ? { voice_settings: { speed: opts.pace } } : {}),
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        }),
      ),
    );
    if (!res.ok) throw new Error(`ElevenLabs request failed with status ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  async listVoices(): Promise<VoiceOption[]> {
    const res = await fetch(`${this.baseUrl}/voices`, {
      headers: { 'xi-api-key': this.apiKey, accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`ElevenLabs voice list failed with status ${res.status}`);
    const parsed = ElevenLabsVoicesSchema.safeParse(await res.json());
    if (!parsed.success) throw new Error('ElevenLabs voice list had an unexpected shape');
    return parsed.data.voices
      .map((v) => ({ id: v.voice_id, name: v.name, category: v.category ?? null, labels: v.labels ?? {}, previewUrl: v.preview_url ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async findKidsVoices(language: string): Promise<LibraryVoice[]> {
    const found = new Map<string, LibraryVoice>();
    for (const search of ['kid', 'children', 'bedtime story', 'cartoon']) {
      const q = new URLSearchParams({ page_size: '30', search, language });
      const res = await fetch(`${this.baseUrl}/shared-voices?${q}`, {
        headers: { 'xi-api-key': this.apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`ElevenLabs voice library failed with status ${res.status}`);
      const parsed = ElevenLabsSharedVoicesSchema.safeParse(await res.json());
      if (!parsed.success) throw new Error('ElevenLabs voice library had an unexpected shape');
      for (const v of parsed.data.voices) {
        // Only voices every plan may use, in this language, and actually meant for children.
        if (v.free_users_allowed === false || (v.language && v.language !== language) || found.has(v.voice_id)) continue;
        if (!isKidsVoice({ name: v.name, description: v.description })) continue;
        const labels = Object.fromEntries(
          Object.entries({ gender: v.gender, age: v.age, accent: v.accent, use_case: v.use_case }).filter((e): e is [string, string] => !!e[1]),
        );
        found.set(v.voice_id, {
          id: v.voice_id,
          name: v.name,
          category: 'library',
          labels,
          previewUrl: v.preview_url ?? null,
          ownerPublicId: v.public_owner_id,
          language: v.language ?? null,
          description: v.description ?? null,
        });
      }
    }
    return [...found.values()].slice(0, 24);
  }

  async addLibraryVoice(ownerPublicId: string, voiceId: string, name: string): Promise<string> {
    const res = await fetch(`${this.baseUrl}/voices/add/${encodeURIComponent(ownerPublicId)}/${encodeURIComponent(voiceId)}`, {
      method: 'POST',
      headers: { 'xi-api-key': this.apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ new_name: name.slice(0, 100) }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 400 || res.status === 403)
      throw new Error(
        'ElevenLabs would not add this voice (your plan may have no free voice slots left). Remove an unused voice in ElevenLabs, or pick another.',
      );
    if (!res.ok) throw new Error(`ElevenLabs could not add the voice (status ${res.status})`);
    const parsed = z.object({ voice_id: z.string().min(1) }).safeParse(await res.json());
    if (!parsed.success) throw new Error('ElevenLabs answered adding a voice in an unexpected shape');
    return parsed.data.voice_id;
  }
}

const ElevenLabsSharedVoicesSchema = z.object({
  voices: z.array(
    z.object({
      voice_id: z.string().min(1),
      public_owner_id: z.string().min(1),
      name: z.string(),
      description: z.string().nullish(),
      gender: z.string().nullish(),
      age: z.string().nullish(),
      accent: z.string().nullish(),
      use_case: z.string().nullish(),
      language: z.string().nullish(),
      preview_url: z.string().url().nullish(),
      free_users_allowed: z.boolean().nullish(),
    }),
  ),
});

const ElevenLabsVoicesSchema = z.object({
  voices: z.array(
    z.object({
      voice_id: z.string().min(1),
      name: z.string(),
      category: z.string().nullish(),
      labels: z.record(z.string(), z.string()).nullish(),
      preview_url: z.string().url().nullish(),
    }),
  ),
});

/** Null when no key is configured: narration is then silent and the UI says so. */
export function createVoiceProvider(env: {
  ELEVENLABS_API_KEY?: string;
  ELEVENLABS_MODEL?: string;
  ELEVENLABS_BASE_URL?: string;
  VOICE_MAX_CONCURRENT?: number;
}): VoiceProvider | null {
  configureProviderLimits({ voice: env.VOICE_MAX_CONCURRENT });
  if (!env.ELEVENLABS_API_KEY) return null;
  const base = providerBaseUrl(env.ELEVENLABS_BASE_URL, DEFAULT_ELEVENLABS_BASE_URL, 'ELEVENLABS_BASE_URL');
  return new ElevenLabsVoiceProvider(env.ELEVENLABS_API_KEY, env.ELEVENLABS_MODEL || DEFAULT_ELEVENLABS_MODEL, 60_000, base);
}

/**
 * Text AI keys. Every AI with a key joins one chain (OpenAI → Gemini → Claude by default): a call
 * that fails on one (daily limit, no credits, busy, bad reply) goes to the next, so the flow does
 * not stop. Without any key the mock provider runs.
 */
export interface TextProviderEnv {
  /** openai | gemini | claude | mock. Puts that AI first in the chain; mock = no AI. Empty = the order below. */
  AI_PROVIDER?: string;
  /** Chain order, comma separated (default "openai,gemini,claude"); AIs without a key are skipped. */
  AI_PROVIDERS?: string;
  /** failover (default): always start with the first ready AI. balance: take turns between ready AIs. */
  AI_STRATEGY?: string;
  /** "false" = use only the first AI, no fallback. */
  AI_FAILOVER?: string | boolean;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
  OPENAI_BASE_URL?: string;
  ANTHROPIC_API_KEY?: string;
  /** Empty = claude-opus-5-5. */
  ANTHROPIC_MODEL?: string;
  /**
   * Google AI Studio models to try in turn with the one GEMINI_API_KEY, comma separated. Each free
   * model has its own daily allowance, so a used-up one hands over to the next. Empty = the
   * free models below, GEMINI_MODEL first.
   */
  GEMINI_MODELS?: string;
}

/** Free AI Studio text models, best value first (each has its own free daily allowance). */
export const FREE_GEMINI_MODELS = [
  DEFAULT_GEMINI_MODEL,
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
  'gemma-4-26b-a4b-it',
  'gemma-4-31b-it',
] as const;

const TEXT_AIS = ['openai', 'gemini', 'claude'] as const;
type TextAiName = (typeof TEXT_AIS)[number];

export function createTextProvider(env: TextProviderEnv & { AI_MAX_CONCURRENT?: number }): TextAIProvider {
  configureProviderLimits({ ai: env.AI_MAX_CONCURRENT });
  const first = (env.AI_PROVIDER ?? '').toLowerCase();
  if (first === 'mock') return new MockTextProvider();
  if (first && !(TEXT_AIS as readonly string[]).includes(first))
    throw new Error(`Unknown AI_PROVIDER "${env.AI_PROVIDER}" (use openai, gemini, claude or mock)`);
  const keyOf: Record<TextAiName, string | undefined> = { openai: env.OPENAI_API_KEY, gemini: env.GEMINI_API_KEY, claude: env.ANTHROPIC_API_KEY };
  const keyName: Record<TextAiName, string> = {
    openai: 'OPENAI_API_KEY',
    gemini: 'GEMINI_API_KEY (free key from Google AI Studio)',
    claude: 'ANTHROPIC_API_KEY',
  };
  if (first && !keyOf[first as TextAiName]) throw new Error(`AI_PROVIDER=${first} needs ${keyName[first as TextAiName]}`);

  const listed = (env.AI_PROVIDERS || TEXT_AIS.join(','))
    .split(',')
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean);
  const unknown = listed.find((n) => !(TEXT_AIS as readonly string[]).includes(n));
  if (unknown) throw new Error(`Unknown AI in AI_PROVIDERS: "${unknown}" (use openai, gemini, claude)`);
  let names = [...new Set([...(first ? [first] : []), ...listed])].filter((n): n is TextAiName => !!keyOf[n as TextAiName]);
  if (String(env.AI_FAILOVER ?? '').toLowerCase() === 'false') names = names.slice(0, 1);
  if (!names.length) return new MockTextProvider();

  const geminiModels = [
    ...new Set([env.GEMINI_MODEL, ...(env.GEMINI_MODELS ? env.GEMINI_MODELS.split(',') : FREE_GEMINI_MODELS)].map((m) => (m ?? '').trim()).filter(Boolean)),
  ];
  const failover = String(env.AI_FAILOVER ?? '').toLowerCase() !== 'false';
  const chained = names.length > 1 || (names[0] === 'gemini' && geminiModels.length > 1 && failover);
  const retry = chained ? TEXT_RETRY_CHAINED : TEXT_RETRY;
  const build = (n: TextAiName): TextAIProvider => {
    if (n === 'gemini') return new OpenAITextProvider(env.GEMINI_API_KEY!, geminiModels[0] ?? DEFAULT_GEMINI_MODEL, DEFAULT_GEMINI_BASE_URL, 'gemini', retry);
    if (n === 'claude') {
      const model = env.ANTHROPIC_MODEL || DEFAULT_CLAUDE_MODEL;
      return new JsonTextProvider('claude', model, claudeJsonCall(env.ANTHROPIC_API_KEY!, model, { maxRetries: chained ? 1 : 2 }));
    }
    const base = providerBaseUrl(env.OPENAI_BASE_URL, DEFAULT_OPENAI_BASE_URL, 'OPENAI_BASE_URL');
    return new OpenAITextProvider(env.OPENAI_API_KEY!, env.OPENAI_MODEL || 'gpt-4o-mini', base, 'openai', retry);
  };
  const providers = names.flatMap((n) =>
    n === 'gemini' && geminiModels.length > 1 && chained
      ? geminiModels.map((m) => new OpenAITextProvider(env.GEMINI_API_KEY!, m, DEFAULT_GEMINI_BASE_URL, 'gemini', TEXT_RETRY_CHAINED))
      : [build(n)],
  );
  if (providers.length === 1) return providers[0]!;
  const strategy = (env.AI_STRATEGY || 'failover').toLowerCase();
  if (strategy !== 'failover' && strategy !== 'balance') throw new Error(`Unknown AI_STRATEGY "${env.AI_STRATEGY}" (use failover or balance)`);
  return new FailoverTextProvider(providers, strategy);
}
export * from './context';
export * from './provider-url';
export * from './duration';
export * from './search';
export * from './stock';
export * from './limits';
import { configureProviderLimits, politely, providerLimits, type RetryOptions } from './limits';
export * from './claude';
export * from './failover';
export * from './voice';
export * from './model-output';
export * from './json-reply';
export * from './image-gen';
export * from './video-gen';
export * from './pasted-script';
export * from './fact-plan';
export * from './brief';
