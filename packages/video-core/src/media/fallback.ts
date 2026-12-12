import type { SynthesisInput, SynthesisResult, Voice, VoiceAdapter } from './types.js';
import { MediaProviderError } from './types.js';

/**
 * The closest voice on another provider, so a backup keeps the same kind of narrator (a kid stays
 * a kid, a woman stays a woman). Keys and values are voice ids.
 */
export const VOICE_TWINS: Record<string, string> = {
  'azure-ne-kid-girl': 'gemini-kids-leda',
  'azure-ne-kid-boy': 'gemini-kids-puck',
  'azure-en-kid-girl': 'gemini-kids-leda',
  'azure-ne-female': 'gemini-sulafat',
  'azure-ne-male': 'gemini-charon',
  'gemini-kids-leda': 'azure-ne-kid-girl',
  'gemini-kids-puck': 'azure-ne-kid-boy',
  'gemini-kids-achird': 'azure-ne-kid-boy',
  'gemini-sulafat': 'azure-ne-female',
  'gemini-charon': 'azure-ne-male',
};

/** English kids' narration on Azure: the real child's voice reads English better than the Nepali ones. */
const ENGLISH_KID_ON_AZURE = 'azure-en-kid-girl';

export interface FallbackVoiceOptions {
  /** Called when a provider fails and the next one takes over. Gets a safe message only. */
  onFallback?: (from: string, to: string, reason: string) => void;
}

/**
 * Several voice providers in order of preference: the first is tried, and a failure (allowance used
 * up, outage, rejected key) hands the narration to the next. A voice the person picked goes to its
 * own provider first, so choosing a backup provider's voice still gets that voice when it can.
 * Each result names the provider that actually spoke, for the asset's licence and usage records.
 */
export class FallbackVoiceAdapter implements VoiceAdapter {
  readonly provider: string;
  readonly model: string;
  private voiceIds: Map<VoiceAdapter, Set<string>> | null = null;

  constructor(
    private readonly adapters: VoiceAdapter[],
    private readonly opts: FallbackVoiceOptions = {},
  ) {
    if (adapters.length === 0) throw new Error('FallbackVoiceAdapter needs at least one provider');
    this.provider = adapters.map((a) => a.provider).join('+');
    this.model = adapters.map((a) => a.model).join('+');
  }

  /** Every provider's voices, the preferred provider's first. A provider that fails is left out. */
  async listVoices(signal?: AbortSignal): Promise<Voice[]> {
    const lists = await Promise.all(
      this.adapters.map((a) => a.listVoices(signal).catch(() => [] as Voice[])),
    );
    this.voiceIds = new Map(this.adapters.map((a, i) => [a, new Set(lists[i]?.map((v) => v.id))]));
    const seen = new Set<string>();
    return lists.flat().filter((v) => !seen.has(v.id) && seen.add(v.id));
  }

  async synthesize(input: SynthesisInput, signal?: AbortSignal): Promise<SynthesisResult> {
    const ids = this.voiceIds ?? (await this.listVoices(signal), this.voiceIds);
    const owns = (a: VoiceAdapter, id: string) => !!ids?.get(a)?.has(id);
    const order = [
      ...this.adapters.filter((a) => owns(a, input.voiceId)),
      ...this.adapters.filter((a) => !owns(a, input.voiceId)),
    ];
    let last: unknown;
    for (const [i, adapter] of order.entries()) {
      if (signal?.aborted) throw new MediaProviderError('Voice generation was cancelled', false);
      const voiceId = this.voiceFor(adapter, input, owns);
      try {
        const r = await adapter.synthesize({ ...input, voiceId }, signal);
        return { ...r, provider: adapter.provider, model: adapter.model, voiceId };
      } catch (err) {
        if (signal?.aborted) throw err;
        last = err;
        const next = order[i + 1];
        if (next) {
          const reason = err instanceof MediaProviderError ? err.message : 'unexpected error';
          this.opts.onFallback?.(adapter.provider, next.provider, reason);
        }
      }
    }
    throw last instanceof MediaProviderError
      ? last
      : new MediaProviderError('No voice provider could read the narration', true);
  }

  /** The chosen voice when this provider has it, else its twin here, else the provider's default. */
  private voiceFor(
    adapter: VoiceAdapter,
    input: SynthesisInput,
    owns: (a: VoiceAdapter, id: string) => boolean,
  ): string {
    if (owns(adapter, input.voiceId)) return input.voiceId;
    let twin = VOICE_TWINS[input.voiceId];
    if (twin === 'azure-ne-kid-girl' && input.language === 'en') twin = ENGLISH_KID_ON_AZURE;
    return twin && owns(adapter, twin) ? twin : input.voiceId;
  }
}
