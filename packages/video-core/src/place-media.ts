/**
 * Phase 10 — puts the owner's own photos/clips for a video onto its scenes, in order.
 * Scenes that already have a visual keep it; media beyond the number of scenes is left unused
 * (the scene editor can swap any of them later), and scenes without media keep template motion.
 */
export interface PlaceableScene {
  assetId?: string | null;
  mode: string;
}

export function placeMedia<T extends PlaceableScene>(scenes: readonly T[], mediaIds: readonly string[]): T[] {
  const queue = [...new Set(mediaIds)];
  return scenes.map((s) => {
    if (s.assetId) return { ...s };
    const next = queue.shift();
    return next ? { ...s, assetId: next, mode: 'USER_ASSET' } : { ...s };
  });
}
