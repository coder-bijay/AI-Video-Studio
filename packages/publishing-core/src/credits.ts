/**
 * Phase 8/12 — credits for openly licensed stock images (CC BY / CC BY-SA need attribution).
 *
 * The publish description gets a "Credits" block listing every image in the published revision
 * (scene visuals and the custom thumbnail) whose licence requires it. Lines the owner already
 * wrote are not repeated, and the block is never silently cut: if it does not fit the platform
 * limit, publishing is refused with a clear reason instead.
 */

export interface CreditSource {
  /** Asset.generation JSON (provenance) as stored. */
  generation: unknown;
}

interface StockProvenance {
  attribution?: unknown;
  attributionRequired?: unknown;
}

/** Attribution lines required by the given assets, de-duplicated, in first-use order. */
export function requiredCredits(assets: CreditSource[]): string[] {
  const out: string[] = [];
  for (const a of assets) {
    const stock = (a.generation as { stock?: StockProvenance } | null)?.stock;
    if (!stock || stock.attributionRequired !== true || typeof stock.attribution !== 'string') continue;
    const line = stock.attribution.trim();
    if (line && !out.includes(line)) out.push(line);
  }
  return out;
}

export const CREDITS_HEADING = 'Credits:';

/** The description with a credits block appended (missing lines only). */
export function withCredits(description: string, credits: string[]): string {
  const missing = credits.filter((c) => !description.includes(c));
  if (!missing.length) return description;
  const block = `${CREDITS_HEADING}\n${missing.map((c) => `- ${c}`).join('\n')}`;
  return description.trim() ? `${description.trimEnd()}\n\n${block}` : block;
}
