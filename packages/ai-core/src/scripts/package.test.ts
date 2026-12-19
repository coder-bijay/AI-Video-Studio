import { describe, expect, it } from 'vitest';
import { contentPackageMarkdown, plannedTimes, scriptChapters } from './package.js';
import { parseScriptContent, type ScriptContent } from './schema.js';

const scene = (over: object = {}) => ({
  kind: 'POINT',
  narration: 'Cats purr when they are calm.',
  onScreenText: 'Calm cats',
  visualPrompt: 'A ginger cat asleep',
  motionPrompt: 'slow zoom',
  transition: 'FADE',
  durationSec: 12,
  factual: false,
  claimIds: [],
  ...over,
});
const script = (over: object = {}): ScriptContent =>
  parseScriptContent({
    language: 'en',
    title: 'Why cats purr',
    hook: 'Ever heard a purr?',
    intro: '',
    keyPoints: [],
    cta: 'Follow for more.',
    ending: '',
    scenes: [
      scene({ onScreenText: 'Hello' }),
      scene({ sfx: 'CHIME', speaker: 'Pip' }),
      scene({ onScreenText: '' }),
    ],
    metadata: {
      title: 'Why cats purr',
      description: 'All about purring.',
      caption: 'Purr!',
      hashtags: ['#cats', '#purr'],
      thumbnailText: 'PURR',
    },
    music: { mood: 'CALM', bpm: 90 },
    ...over,
  }).data as ScriptContent;
const build = (
  content: ScriptContent,
  sources = [] as { fact: string; title: string; url: string }[],
) => contentPackageMarkdown({ content, version: 2, times: plannedTimes(content.scenes), sources });

describe('contentPackageMarkdown', () => {
  it('holds everything needed to make and post the video', () => {
    const md = build(script({ learningGoals: ['Say why cats purr'] }), [
      { fact: 'Cats purr.', title: 'Cat page', url: 'https://example.org/cat' },
    ]);
    expect(md).toContain('Script version 2 · 3 scenes · about 0:36');
    expect(md).toContain('## Learning goals\n\n- Say why cats purr');
    expect(md).toContain(
      '| 2 | 0:12–0:24 | Pip: Cats purr when they are calm. | Calm cats | Fade | Chime |',
    );
    expect(md).toContain('- Music: Calm, 90 bpm');
    expect(md).toContain('- 0:12 (scene 2): Chime');
    expect(md.match(/A ginger cat asleep/g)).toHaveLength(3);
    expect(md).toContain('#cats #purr');
    expect(md).toContain('- Cats purr. Cat page: <https://example.org/cat>');
  });

  it('adds chapters to the description only when the video is long enough', () => {
    const long = script();
    expect(scriptChapters(long, plannedTimes(long.scenes))).toEqual([
      { start: 0, title: 'Hello' },
      { start: 12, title: 'Calm cats' },
      { start: 24, title: 'Cats purr when they are calm.' },
    ]);
    expect(build(long)).toContain('All about purring.\n\n0:00 Hello\n0:12 Calm cats');
    const short = script({ scenes: [scene({ durationSec: 4 }), scene({ durationSec: 4 })] });
    expect(scriptChapters(short, plannedTimes(short.scenes))).toEqual([]);
    expect(build(short)).not.toContain('0:00 Calm cats');
  });

  it('uses the script’s chapter titles, and about ten chapters at most without them', () => {
    const scenes = Array.from({ length: 30 }, (_, i) =>
      scene({ onScreenText: `Part ${String(i)}`, chapter: i % 10 ? null : `Chapter ${String(i)}` }),
    );
    const long = script({ scenes });
    expect(scriptChapters(long, plannedTimes(long.scenes)).map((c) => c.title)).toEqual([
      'Chapter 0',
      'Chapter 10',
      'Chapter 20',
    ]);
    const plain = script({ scenes: scenes.map((s) => ({ ...s, chapter: null })) });
    const n = scriptChapters(plain, plannedTimes(plain.scenes)).length;
    expect(n).toBeGreaterThanOrEqual(3);
    expect(n).toBeLessThanOrEqual(10);
  });

  it('leaves out empty parts and says when there is no music', () => {
    const md = build(
      script({ music: { mood: 'NONE', bpm: 100 }, scenes: [scene()], hook: '', cta: '' }),
    );
    expect(md).toContain('- No music');
    for (const h of ['Learning goals', 'Characters', 'Sources', 'Hook and call to action'])
      expect(md).not.toContain(`## ${h}`);
  });

  it('keeps script text from breaking the document', () => {
    const md = build(
      script({
        scenes: [
          scene({ narration: 'A | B\n<img src=x> [link](http://x)', visualPrompt: 'x\n```\n# y' }),
        ],
      }),
    );
    expect(md).toContain('A \\| B \\<img src=x\\> \\[link\\](http://x)');
    expect(md).toContain('````text\nx\n```\n# y\n````');
  });
});
