import type { PrismaClient, UsageKind } from './generated/prisma/client.js';

/**
 * Estimated list prices in USD per unit. They are estimates for planning, not invoices: real
 * prices change, and each provider's bill is the source of truth. Mock and local providers cost 0.
 * Keys are `provider` or `provider:model`; the most specific match wins.
 */
export const PRICE_PER_UNIT: Record<string, Partial<Record<UsageKind, number>>> = {
  // LLM: per token (input and output averaged).
  openai: { LLM: 2.5 / 1_000_000, IMAGE: 0.04 },
  'openai:gpt-4o-mini': { LLM: 0.3 / 1_000_000 },
  anthropic: { LLM: 6 / 1_000_000 },
  // Voice: per character.
  elevenlabs: { VOICE: 0.18 / 1000 },
  // Azure free tier (F0): 0.5 million characters a month at no cost; requests stop beyond it.
  azure: { VOICE: 0 },
  // Motion: per second of generated video.
  runway: { MOTION: 0.05 },
  luma: { MOTION: 0.04 },
};

const FREE = new Set(['mock', 'ffmpeg', 'local', 'ffmpeg-mock', 'template']);

export function estimateCostUsd(
  kind: UsageKind,
  provider: string,
  model: string | null,
  quantity: number,
): number | null {
  if (FREE.has(provider) || kind === 'RENDER' || kind === 'PUBLISH') return 0;
  const price =
    (model ? PRICE_PER_UNIT[`${provider}:${model}`]?.[kind] : undefined) ??
    PRICE_PER_UNIT[provider]?.[kind];
  return price === undefined ? null : Math.round(price * quantity * 1e6) / 1e6;
}

export interface UsageInput {
  ownerId: string;
  kind: UsageKind;
  provider: string;
  model?: string | null;
  quantity: number;
  /** tokens, characters, images, seconds or uploads */
  unit: string;
  projectId?: string | null;
  contentItemId?: string | null;
  generationJobId?: string | null;
  publishJobId?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
}

type UsageDb = Pick<PrismaClient, 'usageEvent' | 'contentItem'>;

/**
 * Records one usage event (P13-BE-03). Attributed to the project and job; the project is looked up
 * from the content item when not given. Never throws: losing a usage row must not fail real work.
 */
export async function recordUsage(
  db: UsageDb,
  e: UsageInput,
  onError?: (err: unknown) => void,
): Promise<void> {
  try {
    let projectId = e.projectId ?? null;
    if (!projectId && e.contentItemId) {
      const item = await db.contentItem.findFirst({
        where: { id: e.contentItemId, ownerId: e.ownerId },
        select: { projectId: true },
      });
      projectId = item?.projectId ?? null;
    }
    const model = e.model ?? null;
    const cost = estimateCostUsd(e.kind, e.provider, model, e.quantity);
    await db.usageEvent.create({
      data: {
        ownerId: e.ownerId,
        kind: e.kind,
        provider: e.provider,
        model,
        quantity: e.quantity,
        unit: e.unit,
        projectId,
        contentItemId: e.contentItemId ?? null,
        generationJobId: e.generationJobId ?? null,
        publishJobId: e.publishJobId ?? null,
        inputTokens: e.inputTokens ?? null,
        outputTokens: e.outputTokens ?? null,
        costUsd: cost,
        estimated: true,
      },
    });
  } catch (err) {
    onError?.(err);
  }
}
