/**
 * The text a YouTube upload needs, made from the song: title and alternatives, a description
 * with chapters (timestamps from the plan), hashtags and tags, and one block per Short.
 */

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

export interface ShortPackage {
  file: string;
  title: string;
  seconds: number;
  description: string;
}

export interface YoutubePackageInput {
  title: string;
  alternativeTitles: string[];
  description: string;
  hashtags: string[];
  tags: string[];
  chapters: Chapter[];
  durationSec: number;
  thumbnail: { file: string; text: string };
  shorts: ShortPackage[];
  /** Plain notes on how the video was made (voices, music, art), shown at the end. */
  notes?: string[];
}

/** Tags YouTube accepts: at most 500 characters in total, each counted with its separator. */
export function fitTags(tags: string[], limit = 500): string[] {
  const out: string[] = [];
  let used = 0;
  for (const t of tags.map((x) => x.trim()).filter(Boolean)) {
    const cost = t.length + (out.length ? 1 : 0) + (t.includes(' ') ? 2 : 0);
    if (used + cost > limit) break;
    if (!out.includes(t)) {
      out.push(t);
      used += cost;
    }
  }
  return out;
}

export function youtubePackageMarkdown(p: YoutubePackageInput): string {
  const chapters = youtubeChapters(p.chapters, p.durationSec);
  const description = [
    p.description.trim(),
    ...(chapters.length ? ['', ...chapters.map((c) => `${timestamp(c.start)} ${c.title}`)] : []),
    '',
    p.hashtags.join(' '),
  ].join('\n');
  const lines = [
    `# ${p.title}`,
    '',
    `Length: ${timestamp(p.durationSec)}`,
    '',
    '## Title',
    '',
    p.title,
    '',
    '### Alternative titles',
    '',
    ...p.alternativeTitles.map((t) => `- ${t}`),
    '',
    '## Description (paste as is)',
    '',
    '```text',
    description,
    '```',
    '',
    '## Tags',
    '',
    '```text',
    fitTags(p.tags).join(', '),
    '```',
    '',
    '## Thumbnail',
    '',
    `File: \`${p.thumbnail.file}\` — text: ${p.thumbnail.text}`,
    '',
    '## Shorts',
    '',
  ];
  for (const s of p.shorts)
    lines.push(
      `### ${s.title}`,
      '',
      `File: \`${s.file}\` (${String(Math.round(s.seconds))} s, 1080×1920)`,
      '',
      '```text',
      `${s.description.trim()}\n\n${[...p.hashtags.slice(0, 3), '#Shorts'].join(' ')}`,
      '```',
      '',
    );
  if (p.notes?.length) lines.push('## How it was made', '', ...p.notes.map((n) => `- ${n}`), '');
  lines.push(
    '## Upload settings',
    '',
    "- Audience: **Yes, it's made for kids** (required for children's content; comments and personalised ads are turned off).",
    '- Altered or synthetic content: not needed for a clearly animated cartoon; tick it only if you swap in realistic voices of real people.',
    '',
  );
  return lines.join('\n');
}
