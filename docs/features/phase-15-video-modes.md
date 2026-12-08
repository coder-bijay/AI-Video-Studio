# Phase 15 — Video types, original sound and autopilot

| Field           | Value                                                                        |
| --------------- | ---------------------------------------------------------------------------- |
| Branch          | `feature/phase-15-video-modes`                                               |
| Priority        | P0 (owner request, 2026-12-08)                                               |
| Epic            | Owner requirements beyond the PRD: video types, sound, autopilot             |
| Depends on      | [Phase 7](phase-07-script-studio.md), [Phase 9](phase-09-video-rendering.md) |
| PRD reference   | [PRD](../requirements/PRD.md) §5 (truthfulness), §7 (rendering)              |
| Main code areas | packages/ai-core, packages/video-core, apps/api, apps/web, workers           |
| Status          | Done                                                                         |

**Goal:** One studio for every kind of short video the owner asked for. It works from a one-line
idea all the way to a full brief followed word for word. The sound is original, and an optional
autopilot runs to review. Truthfulness, verification and approval are never bypassed.

## The six video types

| Type          | What the person gives                       | What the studio does                                                                  |
| ------------- | ------------------------------------------- | ------------------------------------------------------------------------------------- |
| `IDEA`        | One line                                    | Writes the script, hook, CTA, visuals, voice, music and effects                       |
| `BRIEF`       | Script or steps, optional assets, hook, CTA | Uses them as the backbone, fills gaps, suggests what is missing                       |
| `FOOTAGE`     | Their photos or clips (required)            | One scene per asset, keeps clip lengths, transitions, motion, shades, an arc or lines |
| `KIDS_RHYME`  | A topic, optional mascot and style link     | Original rhyming verses, an original mascot, bright visuals, playful music            |
| `EXACT_BRIEF` | Their script (required)                     | Narration word for word, in order; nothing added, only labelled and timed             |
| `PRODUCT`     | Product details (required), optional media  | Verified features only, price shown as given, matching music, CTA and link            |

Every script also carries: a hook, steps (scenes), a CTA, music (mood and tempo), per-scene sound
effects and shades, speakers and original characters, and suggestions. SRT subtitles are available
for every version and video.

## Tasks

- [x] `P15-BE-01` Mode and brief on content items (`ContentItem.mode`, `brief`), validated per mode;
      brief assets must be the owner's ready images or clips.
- [x] `P15-BE-02` Read the mode and brief from chat requests ("make the final video automatically"
      turns autopilot on).
- [x] `P15-AI-01` Script schema: mode, music, characters, suggestions; per scene speaker, asset,
      sound effect and shade. Old scripts read with safe defaults and render as before.
- [x] `P15-AI-02` One writer per type in the offline writer, plus prompt rules for model-written
      scripts: originality, exact wording, asset order, verified product features only.
- [x] `P15-AI-03` Checks: unknown asset references and any change to an exact script are blocking.
- [x] `P15-WK-01` The media step uses the scene's own asset (owner-checked) instead of generating.
- [x] `P15-WK-02` Original music beds (five moods, 60–180 bpm) and six sound effects synthesized
      from plain waveforms. Music is ducked under narration and effects land at scene starts.
- [x] `P15-WK-03` Per-scene colour shades (warm, cool, vintage, vignette, bright, dusk).
- [x] `P15-WK-04` On-screen text that only repeats burned-in subtitles is left out.
- [x] `P15-BE-03` SRT downloads: exact timing for a rendered video, planned timing for a version.
- [x] `P15-BE-04` Autopilot: script → media → render through the same services and gates, stopping
      at review; failures and gates wait for the person; no automatic re-render after edits.
- [x] `P15-FE-01` "What are you making?" cards and the full brief form on new ideas; brief panel,
      editing and autopilot status on the item page.
- [x] `P15-FE-02` Script studio: suggestions, hook, CTA, music and tempo, characters; per scene
      speaker, sound effect and shade. Video studio: music on/off and level, effects on/off.
- [x] `P15-QA-01` Unit, worker and API tests per type; a live run of all six types to review;
      smoke test covers autopilot.

## Acceptance criteria

- [x] AC-15.1: Each of the six types produces a valid, renderable script from its inputs.
- [x] AC-15.2: Exact briefs keep every word; footage uses every given asset in order.
- [x] AC-15.3: Product videos never state an unverified feature; the price is shown as given.
- [x] AC-15.4: Music and effects are generated, never sampled; they can be turned off.
- [x] AC-15.5: Autopilot never verifies claims, approves or publishes, and stops at review.
- [x] AC-15.6: Scripts and videos stored before Phase 15 still read and render unchanged.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).

## How it was built

- **Data.** Migration `20261208222213_video_modes` adds `VideoMode` and `ContentItem.mode` /
  `brief`. It is expand-only, with defaults (`IDEA`, `{}`). The brief is validated with
  `videoBriefSchema` plus `briefIssues(mode, brief)`; the API also checks that brief assets are
  owned, ready images or clips.
- **Scripts.** `packages/ai-core/src/scripts`: `schema.ts` (fields and `parseScriptContent` for old
  rows), `heuristic.ts` (offline writers per type), `prompt.ts` (model rules), `generate.ts`
  (`checkAssetReferences`, `checkExactScript`). The worker re-reads brief assets before writing.
- **Sound and look.** `packages/video-core/src/render/sound.ts`: `musicExpression` builds an
  FFmpeg `aevalsrc` chord progression per mood (bars of four beats, short attack, decaying strikes,
  bass and kick where the mood has them); `synthSfx` makes the six effects; `shadeFilter` maps
  shades to `colortemperature`, `curves`, `vignette` and `eq`. `composeVideo` adds the music with
  `sidechaincompress` keyed by the narration and a limiter. The render options `music`,
  `musicVolume` (default 0.35) and `soundEffects` are stored with each video.
- **Autopilot.** `apps/api/src/autopilot`: a sweep every `AUTOPILOT_INTERVAL_SEC` (default 15; 0 is
  off) plus `GET /content-items/:id/autopilot` and `POST …/autopilot/advance`. It calls
  `ScriptsService.generate`, `MediaService.generate` (first voice for the language) and
  `VideosService.render` with defaults, so every gate applies. Once a video is ready, later script
  edits wait for the person's "Continue now".
- **SRT.** `GET /videos/:id/subtitles.srt` converts the stored WebVTT (`vttToSrt`).
  `GET /script-versions/:id/subtitles.srt` times cues from narration or the planned scene lengths.
- **Quality pass.** Rendering all six types end to end found and fixed:
  - stories ignoring the prompt;
  - titles pasted mid-sentence;
  - file names read aloud in footage videos;
  - rhymes about the title instead of the topic;
  - a missing price scene;
  - scenes padded with silence (a short script now makes a shorter video, with a note);
  - on-screen text repeating the subtitles.
