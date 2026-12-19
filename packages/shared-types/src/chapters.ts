/** Chapters for a video's description, as YouTube reads them. */

export interface Chapter {
  start: number;
  title: string;
}

export const timestamp = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${String(h)}:${String(m).padStart(2, '0')}:${r}` : `${String(m)}:${r}`;
};

/**
 * YouTube shows chapters only when the first starts at 0:00, there are at least three and each
 * lasts 10 seconds or more. A short section is folded into the chapter before it.
 */
export function youtubeChapters(sections: Chapter[], total: number): Chapter[] {
  const sorted = [...sections].sort((a, b) => a.start - b.start);
  const out: Chapter[] = [];
  for (const [i, s] of sorted.entries()) {
    const start = i === 0 ? 0 : Math.floor(s.start);
    const last = out[out.length - 1];
    if (last && start - last.start < 10) {
      // The chapter before is too short: fold it into the one before it, unless it is the first.
      const before = out[out.length - 2];
      if (!before || start - before.start < 10) continue;
      out.pop();
    }
    out.push({ start, title: s.title });
  }
  // The last chapter must also last 10 s.
  while (out.length > 1 && total - (out[out.length - 1]?.start ?? 0) < 10) out.pop();
  return out.length >= 3 ? out : [];
}
