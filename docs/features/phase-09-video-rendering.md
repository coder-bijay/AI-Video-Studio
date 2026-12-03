# Phase 9 — Video composition and rendering

| Field           | Value                                                  |
| --------------- | ------------------------------------------------------ |
| Branch          | `feature/phase-09-video-rendering`                     |
| Priority        | P0                                                     |
| Epic            | US-EPIC-08 Video Production                            |
| Depends on      | [Phase 8](phase-08-voice-image-assets.md)              |
| PRD reference   | [PRD](../requirements/PRD.md) §7, §12 Video/VideoScene |
| Main code areas | apps/video-worker, packages/video-core                 |
| Status          | Not started                                            |

**Goal:** Render vertical videos using AI animation, template motion or hybrid composition.

## Frontend

- [ ] `P09-FE-01` Build scene timeline/configuration UI.
- [ ] `P09-FE-02` Allow AI-animated, template-motion and hybrid modes.
- [ ] `P09-FE-03` Display render progress and preview.

## Video worker

- [ ] `P09-WK-01` Implement Video and VideoScene with immutable revisions.
- [ ] `P09-WK-02` Integrate AI image-to-video generation.
- [ ] `P09-WK-03` Build Remotion templates for titles, captions, transitions and overlays.
- [ ] `P09-WK-04` Use FFmpeg for composition, encoding, audio mix and optional subtitle burn-in.
- [ ] `P09-WK-05` Support default 9:16, 1080×1920, 30 FPS, H.264/AAC output.
- [ ] `P09-WK-06` Validate integrity, duration, dimensions, audio and subtitle timing.
- [ ] `P09-WK-07` Clean temporary files and support resumable jobs.

## QA

- [ ] `P09-QA-01` Test variable scene durations and mixed render modes.
- [ ] `P09-QA-02` Test audio sync, safe areas, subtitles and render recovery.

## Acceptance criteria

- [ ] AC-09.1: Script version produces a rendered video.
- [ ] AC-09.2: Both production modes work.
- [ ] AC-09.3: Output passes technical checks.
- [ ] AC-09.4: Every new render creates a new revision.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
