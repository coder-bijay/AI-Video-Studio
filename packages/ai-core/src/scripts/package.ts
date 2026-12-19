import { timestamp, youtubeChapters } from '@uvs/shared-types';
import type { ScriptContent } from './schema.js';

/** When one scene plays, in seconds from the start. */
export interface SceneTime {
  start: number;
  end: number;
}

export interface PackageSource {
  fact: string;
  title: string;
  url: string;
}

export interface ContentPackageInput {
  content: ScriptContent;
  version: number;
  /** One per scene: from the voice recording when there is one, else the planned length. */
  times: SceneTime[];
  sources: PackageSource[];
}

/** Scene times from the planned lengths, back to back. */
export function plannedTimes(scenes: readonly { durationSec: number }[]): SceneTime[] {
  let at = 0;
  return scenes.map((s) => {
    const start = at;
    at += s.durationSec;
    return { start, end: at };
  });
}

/** The video's YouTube chapters, from the script's chapter titles or its scenes (none when the video is too short for them). */
export function scriptChapters(content: Pick<ScriptContent, 'scenes'>, times: SceneTime[]) {
  const total = times.at(-1)?.end ?? 0;
  const start = (i: number) => times[i]?.start ?? 0;
  const titled = content.scenes.flatMap((s, i) =>
    s.chapter?.trim() ? [{ start: start(i), title: oneLine(s.chapter) }] : [],
  );
  if (titled.length >= 3) return youtubeChapters(titled, total);
  // No chapter titles: scenes stand in for them, at most about ten however long the video is.
  const gap = total / 10;
  let last = -Infinity;
  return youtubeChapters(
    content.scenes.flatMap((s, i) => {
      if (start(i) - last < gap) return [];
      last = start(i);
      const title =
        oneLine(s.onScreenText) || oneLine(s.narration).split(' ').slice(0, 8).join(' ');
      return [{ start: start(i), title }];
    }),
    total,
  );
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Text shown as written: Markdown and HTML signs in it never change the document. */
const plain = (s: string) => oneLine(s).replace(/[\\`*_[\]<>|]/g, '\\$&');
const cell = (s: string) => plain(s) || '—';
/** Text to paste as is. The fence is longer than any run of backticks inside it. */
const fenced = (s: string) => {
  const runs = s.match(/`+/g) ?? [];
  const fence = '`'.repeat(Math.max(3, ...runs.map((r) => r.length + 1)));
  return [`${fence}text`, s.trim(), fence];
};
const bullets = (items: string[]) => items.map((x) => `- ${plain(x)}`);
const named = (v: string) => v.toLowerCase().replace(/^./, (c) => c.toUpperCase());

/**
 * The whole content package of one script version as a Markdown document: goals, the timed scene
 * table, image prompts, music and effects, and the text to post. It is built only from what the
 * version holds, so editing the script is how the package is edited.
 */
export function contentPackageMarkdown({
  content: c,
  version,
  times,
  sources,
}: ContentPackageInput): string {
  const total = times.at(-1)?.end ?? 0;
  const chapters = scriptChapters(c, times);
  const section = (title: string, lines: string[]) =>
    lines.length ? ['', `## ${title}`, '', ...lines] : [];
  const at = (i: number) => timestamp(times[i]?.start ?? 0);
  const effects = c.scenes.flatMap((s, i) =>
    s.sfx ? [`- ${at(i)} (scene ${String(i + 1)}): ${named(s.sfx)}`] : [],
  );
  const description = [
    c.metadata.description.trim(),
    chapters.map((x) => `${timestamp(x.start)} ${x.title}`).join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n');

  return [
    `# ${plain(c.title)}`,
    '',
    `Script version ${String(version)} · ${String(c.scenes.length)} scenes · about ${timestamp(Math.round(total))}`,
    ...section('Learning goals', bullets(c.learningGoals)),
    ...section('Hook and call to action', [
      ...(c.hook.trim() ? [`- Hook: ${plain(c.hook)}`] : []),
      ...c.hookVariants.map((h) => `- Other hook: ${plain(h)}`),
      ...(c.cta.trim() ? [`- Call to action: ${plain(c.cta)}`] : []),
    ]),
    ...section('Scenes', [
      '| # | Time | Voice | On screen | Transition | Sound |',
      '| --- | --- | --- | --- | --- | --- |',
      ...c.scenes.map(
        (s, i) =>
          `| ${String(i + 1)} | ${at(i)}–${timestamp(times[i]?.end ?? 0)} | ${
            s.speaker ? `${plain(s.speaker)}: ` : ''
          }${cell(s.narration)} | ${cell(s.onScreenText)} | ${named(s.transition)} | ${
            s.sfx ? named(s.sfx) : '—'
          } |`,
      ),
    ]),
    ...section(
      'Characters',
      bullets(c.characters.map((x) => (x.description ? `${x.name}: ${x.description}` : x.name))),
    ),
    ...section(
      'Image prompts',
      c.scenes.flatMap((s, i) => [
        ...(i ? [''] : []),
        `### Scene ${String(i + 1)}`,
        '',
        ...(s.assetId ? ['Uses your own media.', ''] : []),
        ...fenced(s.visualPrompt || 'No picture prompt.'),
        ...(s.motionPrompt.trim() ? ['', `Motion: ${plain(s.motionPrompt)}`] : []),
      ]),
    ),
    ...section('Music and sound', [
      c.music.mood === 'NONE'
        ? '- No music'
        : `- Music: ${named(c.music.mood)}, ${String(c.music.bpm)} bpm, for the whole video`,
      ...effects,
    ]),
    ...section('Title', fenced(c.metadata.title)),
    ...section('Description', description ? fenced(description) : []),
    ...section('Caption', c.metadata.caption.trim() ? fenced(c.metadata.caption) : []),
    ...section('Hashtags', c.metadata.hashtags.length ? fenced(c.metadata.hashtags.join(' ')) : []),
    ...section(
      'Thumbnail text',
      c.metadata.thumbnailText.trim() ? fenced(c.metadata.thumbnailText) : [],
    ),
    ...section(
      'Sources',
      sources.map((s) => `- ${plain(s.fact)} ${plain(s.title)}: <${s.url}>`),
    ),
    '',
  ].join('\n');
}
