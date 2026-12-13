# Phase 9 — Video composition and rendering

| Field           | Value                                                  |
| --------------- | ------------------------------------------------------ |
| Branch          | `feature/phase-09-video-rendering`                     |
| Priority        | P0                                                     |
| Epic            | US-EPIC-08 Video Production                            |
| Depends on      | [Phase 8](phase-08-voice-image-assets.md)              |
| PRD reference   | [PRD](../requirements/PRD.md) §7, §12 Video/VideoScene |
| Main code areas | apps/video-worker, packages/video-core                 |
| Status          | Done (2 items need decisions; see notes)               |

**Goal:** Render vertical videos using AI animation, template motion or hybrid composition.

## Frontend

- [x] `P09-FE-01` Build scene timeline/configuration UI.
- [x] `P09-FE-02` Allow AI-animated, template-motion and hybrid modes.
- [x] `P09-FE-03` Display render progress and preview.

## Video worker

- [x] `P09-WK-01` Implement Video and VideoScene with immutable revisions.
- [x] `P09-WK-02` Integrate AI image-to-video generation. _Free: `MOTION_PROVIDER=free` makes living-picture clips on the worker with FFmpeg (no key). Paid: Google's Gemini Omni Flash on the Gemini API (`MOTION_PROVIDER=gemini`, same `GEMINI_API_KEY`, paid tier only). The FFmpeg stand-in (`MOTION_PROVIDER=mock`) stays for development._
- [ ] `P09-WK-03` Build Remotion templates for titles, captions, transitions and overlays. _Titles, on-screen text, captions, transitions and pan/zoom motion are built as FFmpeg + libass templates instead. Remotion was not adopted: it needs a paid company licence for organisations above three people and a headless Chrome in the worker. Revisit if richer animated layouts are needed._
- [x] `P09-WK-04` Use FFmpeg for composition, encoding, audio mix and optional subtitle burn-in.
- [x] `P09-WK-05` Support default 9:16, 1080×1920, 30 FPS, H.264/AAC output.
- [x] `P09-WK-06` Validate integrity, duration, dimensions, audio and subtitle timing.
- [x] `P09-WK-07` Clean temporary files and support resumable jobs.

## QA

- [x] `P09-QA-01` Test variable scene durations and mixed render modes.
- [x] `P09-QA-02` Test audio sync, safe areas, subtitles and render recovery.

## Acceptance criteria

- [x] AC-09.1: Script version produces a rendered video.
- [x] AC-09.2: Both production modes work. _AI animation currently uses the placeholder provider._
- [x] AC-09.3: Output passes technical checks.
- [x] AC-09.4: Every new render creates a new revision.

## Implementation notes

- Prisma: `Video` (one immutable revision per render: frozen settings, output, poster and subtitle assets,
  SHA-256 checksum, duration, size and the technical checks) and `VideoScene` (frozen asset choices, mode,
  transition, text and the final start/length).
- `packages/video-core/src/render`:
  - `planTimeline`: whole-frame scene lengths that fit narration, a short pause and both transitions; narration
    starts after the incoming transition.
  - `kenBurnsFilter` and `motionFor`: zoom in/out, pan left/right or still, read from the scene's motion prompt.
  - `buildAss`: one ASS script for the title card, on-screen text and captions, shaped by libass/HarfBuzz
    (Devanagari works). Text stays inside safe areas: 8% sides, 10% top, captions 20% above the bottom.
  - `composeVideo`: xfade transitions or cuts, burned-in text, narration placed per scene over silence,
    H.264 (yuv420p) and AAC 48 kHz in a fast-start MP4.
  - `validateOutput`: container, codec, size, frame rate, pixel format, duration, audio codec and length, a full
    decode, subtitle timing and safe areas.
  - `FfmpegMockMotionAdapter`: a placeholder image-to-video model.
- video-worker `video.render`: renders scene clips into a per-video folder and marks each one done, so a retry
  resumes there. AI scenes animate the still once and reuse the clip by generation key. It then composes,
  validates and stores the MP4, poster and VTT. The folder is removed on success or final failure. A render
  that fails its checks is marked FAILED with the results.
- API: `GET /video-render-options`, `POST /script-versions/:id/videos` (202; the same gate as media, every scene
  needs its visual and narration, AI scenes need a provider or a clip, one render per item at a time, unique
  revision numbers), `GET /content-items/:id/videos` and `GET /videos/:id` (signed URLs for the video, poster,
  subtitles and download).
- Web: Video Studio at `/content/:id/video`, with a proportional scene timeline (per-scene mode in hybrid),
  mode, output, frame rate, subtitle and title options, live render progress, playback, check results,
  checksum and the list of revisions.
- Measured locally: a 73-second 1080×1920 template render took about 55 s, and hybrid about 67 s.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
