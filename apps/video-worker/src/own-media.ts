import { rankLibrary } from '@avs/ai-core';

/** A scene asking for the owner's own media ("my photo of…", "use my clip", "our garden"). */
const ASKS_FOR_OWN =
  /\b(my|our|own|uploaded|attached)\s+(photos?|pictures?|images?|videos?|clips?|footage|shots?|recordings?)\b|\buse\s+(my|our|the\s+uploaded)\b/i;

/**
 * Puts the owner's own photos and clips on the scenes they show: an upload whose name tags match a
 * scene's picture description and words goes there (best matches first); a scene that asks for the
 * owner's media gets the next unmatched upload; the rest fill the first free scenes in order (as before).
 */
export function placeOwnMedia<S extends { order: number; visualPrompt?: string; narration: string; assetId: string | null; mode: string }>(
  scenes: readonly S[],
  media: readonly { id: string; tags: string[] }[],
): S[] {
  const out = scenes.map((s) => ({ ...s }));
  const left = new Map(media.map((m) => [m.id, m]));
  const pairs = out
    .flatMap((s, i) => rankLibrary([...left.values()], `${s.visualPrompt ?? ''} ${s.narration}`).map((r) => ({ i, id: r.asset.id, score: r.score })))
    .sort((a, b) => b.score - a.score);
  for (const p of pairs) {
    const s = out[p.i]!;
    if (s.assetId || !left.has(p.id)) continue;
    s.assetId = p.id;
    s.mode = 'USER_ASSET';
    left.delete(p.id);
  }
  const queue = media.filter((m) => left.has(m.id)).map((m) => m.id);
  const free = [
    ...out.filter((s) => !s.assetId && ASKS_FOR_OWN.test(s.visualPrompt ?? '')),
    ...out.filter((s) => !s.assetId && !ASKS_FOR_OWN.test(s.visualPrompt ?? '')),
  ];
  for (const s of free) {
    const id = queue.shift();
    if (!id) break;
    s.assetId = id;
    s.mode = 'USER_ASSET';
  }
  return out;
}
