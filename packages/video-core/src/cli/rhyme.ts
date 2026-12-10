#!/usr/bin/env node
/* eslint-disable no-console -- a command-line tool reports on the terminal */
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import {
  makeSongAudio,
  remixSongAudio,
  renderSongPackage,
  type SongVideoSpec,
} from '../song/render-song.js';

/**
 * Song mode from the command line, with free offline tools only (espeak-ng and ffmpeg):
 *
 *   rhyme audio  <spec.json> <out-dir>   sing the lyrics; writes song.wav and plan.json
 *   rhyme remix  <spec.json> <out-dir>   new music and effects under the saved vocal (no re-voicing)
 *   rhyme render <spec.json> <out-dir>   main video, vertical Shorts, thumbnail, youtube.md
 *
 * Run `audio` first: plan.json holds every section's start and end, so animated clips can be made
 * to the exact length before `render`. Paths in the spec are relative to the spec file.
 */
async function main() {
  const [cmd, specPath, outDir] = process.argv.slice(2);
  if (!cmd || !specPath || !outDir || !['audio', 'remix', 'render'].includes(cmd)) {
    console.error('Usage: rhyme <audio|remix|render> <spec.json> <out-dir>');
    process.exit(2);
  }
  const base = dirname(resolve(specPath));
  const abs = (p: string) => (isAbsolute(p) ? p : resolve(base, p));
  const spec = JSON.parse(await readFile(specPath, 'utf8')) as SongVideoSpec;
  for (const s of spec.sections) {
    s.visual = { ...s.visual, path: abs(s.visual.path) };
    if (s.visualVertical)
      s.visualVertical = { ...s.visualVertical, path: abs(s.visualVertical.path) };
  }
  if (spec.thumbnail) spec.thumbnail.frame = abs(spec.thumbnail.frame);
  if (spec.music?.soundfont) spec.music.soundfont = abs(spec.music.soundfont);
  const dir = resolve(outDir);
  const log = (step: string, done?: number, total?: number) => {
    if (done === undefined || total === undefined) console.log(`• ${step}`);
    else if (done === total || done % 20 === 0)
      console.log(`  ${step} ${String(done)}/${String(total)}`);
  };
  if (cmd === 'audio') {
    const plan = await makeSongAudio(spec, dir, log);
    console.log(`Song: ${plan.total.toFixed(1)} s, ${String(plan.lines.length)} lines`);
    for (const s of plan.sections)
      console.log(`  ${s.start.toFixed(2).padStart(7)} – ${s.end.toFixed(2).padStart(7)}  ${s.id}`);
  } else if (cmd === 'remix') {
    const plan = await remixSongAudio(spec, dir, log);
    console.log(`Remixed: ${plan.total.toFixed(1)} s`);
  } else {
    const r = await renderSongPackage(spec, dir, log);
    console.log(JSON.stringify(r, null, 2));
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
