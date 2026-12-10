# Phase 25 — Song mode for kids rhymes

Kids rhyme videos could only be narrated: each scene's text was read by a voice over a looped
music bed. A real nursery song needs singing on the beat, lyrics children can follow, pauses for
them to answer, and Shorts cut from the main video. Song mode adds those with free, offline
tools (espeak-ng and FFmpeg), so it works before any paid voice or image key is set.

## What it does

| Need                    | How                                                                                                                                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sung melody             | `song/plan.ts` lays each lyric line onto whole bars at the song's tempo, one eighth-note slot per syllable (Devanagari aksharas counted in `song/devanagari.ts`), with an original pentatonic tune.       |
| Singing voice           | `song/voice.ts`: espeak-ng speaks each word on one flat pitch (SSML pitch range 0); Rubber Band (in FFmpeg) tunes it to its note and stretches it to its beats. Robotic, but in tune and on the beat.     |
| Children's chorus       | Answers are spoken by three slightly detuned, staggered voices.                                                                                                                                           |
| Call-and-response hooks | A `CALL` section asks, waits whole bars (a ticking countdown, ? ३ २ १ on screen), then the chorus answers.                                                                                                |
| Karaoke lyrics          | `song/karaoke.ts`: each word fills with colour as it is sung (ASS `\kf`), the next line shows faintly below, answers pop up big, section headings at the top. Wide and vertical layouts.                  |
| Nursery music           | `song/synth.ts`: plucked ukulele (Karplus–Strong), xylophone doubling the tune, claps on 2 and 4, bass, kick, bells. All made in code, nothing sampled. Also a `NURSERY` mood for narrated videos.        |
| Cat sounds and claps    | `MEOW` (a gliding voice through moving vowel formants) and `CLAP`, as scene effects and placed automatically after lines that name the cat or ask for claps.                                              |
| Shorts                  | `song/shorts.ts`: `cutShort` cuts a range into a 1080×1920 Short with fades and a title banner; `COVER` for a vertical master, `BLUR_FILL` for a wide source. `shortRange` picks whole sections, ≤ 60 s.  |
| YouTube text            | `song/youtube.ts`: title and alternatives, description with chapters YouTube accepts (from 0:00, ≥ 3, ≥ 10 s each), hashtags, tags under 500 characters, one block per Short, and made-for-kids settings. |
| Thumbnail               | `renderThumbnail` takes an optional second line (`subtext`).                                                                                                                                              |

## Running it

```bash
pnpm --filter @uvs/video-core build
node packages/video-core/dist/cli/rhyme.js audio  song.json out/   # song.wav + plan.json (section times)
# make each section's picture or clip to the lengths in out/plan.json
node packages/video-core/dist/cli/rhyme.js render song.json out/   # main, Shorts, thumbnail, youtube.md
```

`song.json` is a `SongVideoSpec` (see `song/render-song.ts`): title, tempo, sections (`SUNG`,
`SPOKEN` or `CALL`, with a picture or clip each and an optional vertical one), Shorts by section
id, thumbnail text and the YouTube text.

## Limits and next steps

- The voice is espeak-ng: clear enough for words, but robotic and not a real singer. A natural
  Nepali singing voice needs a singing-capable provider; the plan's per-word notes and timings are
  what such a provider would take.
- "Sing it" on the render form of kids rhyme scripts sings the narration (one section per scene,
  one line per sentence) with karaoke lyrics. Shorts are still cut from the CLI.
