import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeWav, encodeWav } from '../media/wav.js';
import { probe } from '../render/ffmpeg.js';
import { lyricTokens, syllableCount } from './devanagari.js';
import { autoEffects } from './effects.js';
import { buildSongAss, karaokeText, nepaliDigits } from './karaoke.js';
import {
  lineMelody,
  planSong,
  type SongSectionInput,
  spokenKey,
  syllableSlots,
  voicedLines,
} from './plan.js';
import { cutShort, shortRange } from './shorts.js';
import { animalSound } from './animal-sounds.js';
import { backingMidi } from './soundfont.js';
import { meow, renderBacking, SR } from './synth.js';
import { fitTags, timestamp, youtubeChapters, youtubePackageMarkdown } from './youtube.js';

const SECTIONS: SongSectionInput[] = [
  { id: 'open', title: 'सुरुवात', kind: 'SPOKEN', lines: ['ए नानीबाबु! म्याउँ म्याउँ गर्ने बिरालो!'] },
  {
    id: 'verse-1',
    title: 'बिरालोको परिचय',
    kind: 'SUNG',
    leadInBars: 1,
    lines: ['सानो बिरालो, प्यारो बिरालो,', 'म्याउँ म्याउँ, म्याउँ म्याउँ,', 'कति राम्रो हाम्रो बिरालो!'],
  },
  {
    id: 'hook-1',
    title: 'कसले गर्छ?',
    kind: 'CALL',
    call: 'म्याउँ म्याउँ आवाज कसले गर्छ?',
    response: 'बिरालोले!',
  },
  { id: 'cta', title: 'ताली', kind: 'SPOKEN', lines: ['मन पर्छ भने ताली बजाउनुहोस्!'] },
];
const SPOKEN = {
  [spokenKey('open', 0)]: 2.6,
  [spokenKey('hook-1', 'call')]: 2.1,
  [spokenKey('hook-1', 'response')]: 0.8,
  [spokenKey('cta', 0)]: 1.9,
};

describe('Devanagari syllables and lyric words', () => {
  it('counts aksharas: clusters with virama are one syllable, vowels and signs belong to them', () => {
    expect(syllableCount('बिरालो')).toBe(3);
    expect(syllableCount('सानो')).toBe(2);
    expect(syllableCount('प्यारो')).toBe(2);
    expect(syllableCount('गर्छ')).toBe(2);
    expect(syllableCount('आँखा')).toBe(2);
    expect(syllableCount('cat')).toBe(1);
    expect(syllableCount('kitten')).toBe(2);
  });
  it('splits on spaces and joining dashes, keeps punctuation for display and drops emoji', () => {
    expect(lyricTokens('सानो-सानो, नरम-नरम! 🐱')).toEqual([
      { sung: 'सानो', shown: 'सानो-' },
      { sung: 'सानो', shown: 'सानो,' },
      { sung: 'नरम', shown: 'नरम-' },
      { sung: 'नरम', shown: 'नरम!' },
    ]);
  });
});

describe('song plan', () => {
  const plan = planSong(SECTIONS, { bpm: 120, spoken: SPOKEN });

  it('puts lines on half-bars and sections on whole bars, so the music never drifts', () => {
    expect(plan.bar).toBe(2);
    for (const l of plan.lines) {
      expect(l.end - l.start).toBeCloseTo(l.halves * 1, 3);
      expect(l.chords).toHaveLength(l.halves);
      expect((l.start / 1) % 1).toBeCloseTo(0, 6);
    }
    for (const s of plan.sections) expect((s.start / 2) % 1).toBeCloseTo(0, 6);
    expect(plan.total).toBeCloseTo(
      plan.lines.reduce((n, l) => n + l.halves, 0),
      3,
    );
    expect(plan.sections.map((s) => s.id)).toEqual(['open', 'verse-1', 'hook-1', 'cta']);
    expect(plan.sections[1]?.start).toBe(plan.sections[0]?.end);
  });

  it('sings each word inside its line, in order, on a note of the pentatonic scale', () => {
    for (const l of plan.lines.filter((x) => x.kind === 'SUNG')) {
      let t = l.start;
      for (const w of l.words) {
        expect(w.start).toBeGreaterThanOrEqual(t - 1e-9);
        expect(w.end).toBeGreaterThan(w.start);
        expect(w.end).toBeLessThanOrEqual(l.end + 1e-9);
        expect([60, 62, 64, 67, 69, 72]).toContain(w.note);
        expect(w.syllables.length).toBe(syllableCount(w.text));
        t = w.end;
      }
    }
  });

  it('gives meow lines their own motif and ends a section on the home note', () => {
    expect(lineMelody(['म्याउँ', 'म्याउँ'], 0, false)).toEqual([72, 69]);
    const verse = plan.lines.filter((l) => l.section === 'verse-1' && l.kind === 'SUNG');
    expect(verse.at(-1)?.words.at(-1)?.note).toBe(60);
    expect(verse.at(-1)?.chords.at(-1)).toBe('C');
  });

  it('leaves a pause for children to answer between the call and the response', () => {
    const hook = plan.lines
      .filter((l) => l.section === 'hook-1' && l.kind !== 'INSTRUMENTAL')
      .map((l) => l.kind);
    expect(hook).toEqual(['CALL', 'WAIT', 'RESPONSE']);
    const wait = plan.lines.find((l) => l.kind === 'WAIT');
    expect(wait?.words).toEqual([]);
    expect(wait?.halves).toBe(2);
  });

  it('lengthens the last syllables and keeps a breath at the end of the line', () => {
    const { halves, slots } = syllableSlots([2, 3, 2, 3]);
    expect(halves).toBe(3);
    expect(slots.flat().reduce((a, b) => a + b, 0)).toBe(10);
    expect(syllableSlots([2, 3, 2, 3, 3]).slots.map((w) => w.at(-1))).toEqual([1, 1, 1, 1, 2]);
    expect(syllableSlots([2, 2]).halves).toBe(2);
    expect(syllableSlots([2, 2]).slots[1]?.at(-1)).toBe(3);
  });

  it('asks for a measured length for every spoken line, and fails clearly without one', () => {
    expect(voicedLines(SECTIONS).map((v) => [v.key, v.voice])).toEqual([
      ['open:0', 'NARRATOR'],
      ['hook-1:call', 'NARRATOR'],
      ['hook-1:response', 'CHORUS'],
      ['cta:0', 'NARRATOR'],
    ]);
    expect(() => planSong(SECTIONS, { bpm: 120, spoken: {} })).toThrow(/open:0/);
  });

  it('adds a meow after lines about the cat and four claps when asked to clap', () => {
    const fx = autoEffects(plan);
    expect(fx.filter((e) => e.kind === 'MEOW').length).toBeGreaterThanOrEqual(2);
    const claps = fx.filter((e) => e.kind === 'CLAP');
    expect(claps).toHaveLength(4);
    expect((claps[1]?.at ?? 0) - (claps[0]?.at ?? 0)).toBeCloseTo(plan.beat, 6);
  });
});

describe('animal calls follow the words', () => {
  const sections: SongSectionInput[] = [
    { id: 'open', title: 'सुरु', kind: 'SPOKEN', lines: ['आज हाम्रो साथी कुकुर!', 'कुकुर भुक् भुक् गर्छ।'] },
    { id: 'hook', title: 'को हो?', kind: 'CALL', call: 'लामो सुँड कसको?', response: 'हात्तीको!' },
    { id: 'end', title: 'अन्त्य', kind: 'SPOKEN', lines: ['गाई हम्बा भन्छ।', 'बाघ गर्र गर्छ।'] },
  ];
  const spoken = {
    [spokenKey('open', 0)]: 1.5,
    [spokenKey('open', 1)]: 1.5,
    [spokenKey('hook', 'call')]: 1.5,
    [spokenKey('hook', 'response')]: 0.8,
    [spokenKey('end', 0)]: 1.2,
    [spokenKey('end', 1)]: 1.2,
  };
  it('barks for the sound word, trumpets for the answer, and stays quiet for a plain mention', () => {
    const plan = planSong(sections, { bpm: 120, spoken });
    expect(autoEffects(plan).map((e) => e.kind)).toEqual(['BARK', 'TRUMPET', 'MOO', 'ROAR']);
  });
});

describe('karaoke lyrics', () => {
  const plan = planSong(SECTIONS, { bpm: 120, spoken: SPOKEN });
  it('fills each word over exactly its time, after a lead-in', () => {
    const line = plan.lines.find((l) => l.kind === 'SUNG');
    if (!line) throw new Error('no sung line');
    const text = karaokeText(line, line.start - 0.05);
    expect(text.startsWith('{\\k')).toBe(true);
    const total = [...text.matchAll(/\\kf?(\d+)/g)].reduce((n, m) => n + Number(m[1]), 0);
    expect(total / 100).toBeCloseTo((line.words.at(-1)?.end ?? 0) - (line.start - 0.05), 1);
    expect(text).toContain('बिरालो,');
  });
  it('shows answers big, counts down in Nepali digits and adds section headings', () => {
    const ass = buildSongAss(plan, {
      width: 1920,
      height: 1080,
      headings: { 'verse-1': 'बिरालो {\\b1}' },
    });
    expect(ass).toMatch(/,Answer,,0,0,0,,.*बिरालोले!/);
    expect(ass).toContain(`}${nepaliDigits(3)}`);
    expect(ass).toMatch(/,Heading,,0,0,0,,\{\\fad\(250,300\)\}बिरालो b1$/m);
    expect(nepaliDigits(2026)).toBe('२०२६');
  });
  it('places lyrics higher on vertical video, clear of the Shorts buttons', () => {
    const v = buildSongAss(plan, { width: 1080, height: 1920 });
    const lyric = /Style: Lyric,[^\n]*,(\d+),1$/m.exec(v);
    expect(Number(lyric?.[1])).toBeGreaterThanOrEqual(1920 * 0.2);
    // Answers pop up near the top, above the character's face.
    expect(v).toMatch(/Style: Answer,[^\n]*,8,\d+,\d+,307,1$/m);
  });
});

describe('original instruments', () => {
  it('renders a backing exactly as long as the plan, the same every time', () => {
    // One short sung section keeps this quick on a busy CI runner.
    const plan = planSong(
      [{ id: 'v', title: 'V', kind: 'SUNG', lines: ['सानो बिरालो, प्यारो बिरालो,'] }],
      { bpm: 120, spoken: {} },
    );
    const a = renderBacking(plan);
    expect(a.length).toBe(Math.round(plan.total * SR));
    let peak = 0;
    for (const v of a.subarray(0, SR * 4)) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeGreaterThan(0.05);
    expect(renderBacking(plan).subarray(0, 4000)).toEqual(a.subarray(0, 4000));
  });
  it('gives each music style its own band, all the same length and in range', () => {
    const plan = planSong(
      [{ id: 'v', title: 'V', kind: 'SUNG', lines: ['ठूलो हात्ती, मोटो हात्ती,'] }],
      { bpm: 110, spoken: {} },
    );
    const bands = (['playful', 'farm', 'jungle', 'mountain'] as const).map((s) =>
      renderBacking(plan, s),
    );
    for (const b of bands) {
      expect(b.length).toBe(Math.round(plan.total * SR));
      expect(b.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeLessThanOrEqual(0.9);
    }
    // Different bands, not one band with another name.
    expect(bands[1]?.subarray(SR, SR + 2000)).not.toEqual(bands[0]?.subarray(SR, SR + 2000));
    expect(bands[2]?.subarray(SR, SR + 2000)).not.toEqual(bands[3]?.subarray(SR, SR + 2000));
  });
  it('makes animal calls that are short, loud enough and never clip', () => {
    for (const kind of ['BARK', 'MOO', 'TRUMPET', 'ROAR'] as const) {
      const a = animalSound(kind, 3);
      expect(a.length / SR).toBeGreaterThan(0.3);
      expect(a.length / SR).toBeLessThan(2);
      expect(Math.max(...a.map(Math.abs))).toBeCloseTo(0.8, 2);
      expect(a.every(Number.isFinite)).toBe(true);
    }
  });
  it('makes a meow that glides and stays within full scale', () => {
    const m = meow(1);
    expect(m.length / SR).toBeCloseTo(0.78, 2);
    expect(Math.max(...m.map(Math.abs))).toBeCloseTo(0.8, 2);
  });
  it('round-trips WAV encoding', () => {
    const x = new Float32Array([0, 0.5, -0.5, 0.25]);
    const back = decodeWav(encodeWav(x, 48000));
    expect(back.sampleRate).toBe(48000);
    expect([...back.samples].map((v) => Math.round(v * 100) / 100)).toEqual([0, 0.5, -0.5, 0.25]);
  });
});

describe('YouTube package', () => {
  it('formats chapters YouTube accepts: from 0:00, at least 10 s each', () => {
    expect(timestamp(65)).toBe('1:05');
    expect(timestamp(3725)).toBe('1:02:05');
    const ch = youtubeChapters(
      [
        { start: 0.4, title: 'Open' },
        { start: 6, title: 'Too short' },
        { start: 14, title: 'Verse 1' },
        { start: 40, title: 'Verse 2' },
        { start: 95, title: 'End' },
      ],
      100,
    );
    expect(ch.map((c) => c.title)).toEqual(['Open', 'Verse 1', 'Verse 2']);
    expect(ch[0]?.start).toBe(0);
    expect(youtubeChapters([{ start: 0, title: 'a' }], 100)).toEqual([]);
    // A 9-second hook between two verses joins the verse before it; the next verse keeps its own.
    const folded = youtubeChapters(
      [
        { start: 0, title: 'Open' },
        { start: 30, title: 'Verse 1' },
        { start: 49, title: 'Hook' },
        { start: 58, title: 'Verse 2' },
      ],
      90,
    );
    expect(folded.map((c) => c.title)).toEqual(['Open', 'Verse 1', 'Verse 2']);
  });
  it('keeps tags under 500 characters and writes a paste-ready description', () => {
    const many = Array.from({ length: 80 }, (_, i) => `tag number ${String(i)}`);
    expect(fitTags(many).join(',').length).toBeLessThanOrEqual(500);
    const md = youtubePackageMarkdown({
      title: 'बिरालो बिरालो',
      alternativeTitles: ['A'],
      description: 'Desc',
      hashtags: ['#NepaliKidsSong'],
      tags: ['cat'],
      chapters: [
        { start: 0, title: 'a' },
        { start: 20, title: 'b' },
        { start: 40, title: 'c' },
      ],
      durationSec: 60,
      thumbnail: { file: 'thumbnail.jpg', text: 'म्याउँ' },
      shorts: [{ file: 's.mp4', title: 'Short', seconds: 15, description: 'Hi' }],
    });
    expect(md).toContain('0:00 a\n0:20 b\n0:40 c');
    expect(md).toContain('#Shorts');
    expect(md).toContain('made for kids');
  });
});

describe('Shorts (real FFmpeg)', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uvs-short-'));
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=320x180:r=30:d=4',
      '-f',
      'lavfi',
      '-i',
      'sine=f=440:d=4',
      '-shortest',
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      join(dir, 'wide.mp4'),
    ]);
    await writeFile(join(dir, 'x'), '');
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('cuts a range into a vertical clip with a title, blurred fill and sound', async () => {
    await cutShort({
      source: 'wide.mp4',
      out: 'short.mp4',
      dir,
      start: 1,
      end: 3,
      width: 180,
      height: 320,
      mode: 'BLUR_FILL',
      title: 'बिरालो',
    });
    const p = await probe(join(dir, 'short.mp4'));
    const v = p.streams.find((s) => s.codec_type === 'video');
    expect([v?.width, v?.height]).toEqual([180, 320]);
    expect(Number(p.format.duration)).toBeCloseTo(2, 1);
    expect(p.streams.some((s) => s.codec_type === 'audio')).toBe(true);
    expect(await readFile(join(dir, 'short.mp4.title.ass'), 'utf8')).toContain('बिरालो');
  });

  it('chooses whole sections and trims a long Short at a line end', () => {
    const plan = planSong(SECTIONS, { bpm: 120, spoken: SPOKEN });
    const r = shortRange(plan, ['verse-1', 'hook-1']);
    expect(r.start).toBe(plan.sections[1]?.start);
    expect(r.end).toBe(plan.sections[2]?.end);
    const capped = shortRange(plan, ['verse-1', 'hook-1'], 8);
    expect(capped.end - capped.start).toBeLessThanOrEqual(8);
    expect(plan.lines.some((l) => l.end === capped.end)).toBe(true);
    expect(() => shortRange(plan, ['nope'])).toThrow(/nope/);
  });
});

describe('soundfont backing midi', () => {
  const plan = planSong(SECTIONS, { bpm: 120, spoken: SPOKEN });
  const text = (b: Uint8Array, at: number, n: number) =>
    String.fromCharCode(...b.subarray(at, at + n));

  for (const style of ['playful', 'farm', 'jungle', 'mountain'] as const) {
    it(`writes a valid single-track MIDI file for the ${style} style`, () => {
      const midi = backingMidi(plan, style);
      expect(text(midi, 0, 4)).toBe('MThd');
      expect(text(midi, 14, 4)).toBe('MTrk');
      const len = new DataView(midi.buffer, midi.byteOffset).getUint32(18);
      expect(22 + len).toBe(midi.length);
      // ends with the end-of-track meta event
      expect([...midi.subarray(-3)]).toEqual([0xff, 0x2f, 0x00]);
      // has note-ons on the drum channel and on a melodic channel
      const body = [...midi.subarray(22)];
      expect(body.some((b) => b === 0x99)).toBe(true);
      expect(body.some((b) => b === 0x90 || b === 0x91)).toBe(true);
    });
  }
});
