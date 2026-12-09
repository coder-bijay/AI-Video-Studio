# Phase 8 — Voice, image and asset generation

| Field           | Value                                                                |
| --------------- | -------------------------------------------------------------------- |
| Branch          | `feature/phase-08-voice-image-assets`                                |
| Priority        | P0                                                                   |
| Epic            | US-EPIC-07 Media Generation                                          |
| Depends on      | [Phase 7](phase-07-script-studio.md)                                 |
| PRD reference   | [PRD](../requirements/PRD.md) §7, §12 Asset, §13 Assets, §15 uploads |
| Main code areas | apps/video-worker, packages/storage, packages/video-core             |
| Status          | Done (2 QA checks need a person)                                     |

**Goal:** Generate narration and visuals through replaceable providers.

## Frontend

- [x] `P08-FE-01` Build asset generation controls and Media Library.
- [x] `P08-FE-02` Support upload, preview, tags, selection and reuse.
- [x] `P08-FE-03` Add voice selection/pronunciation controls and provenance display.

## Backend/workers

- [x] `P08-BE-01` Implement Asset model and signed upload/confirm APIs.
- [x] `P08-BE-02` Integrate ElevenLabs adapter.
- [x] `P08-BE-03` Integrate image and image-to-video adapters.
- [x] `P08-BE-04` Store provider/model/prompt/source/license/generation metadata.
- [x] `P08-BE-05` Generate timed subtitles.
- [x] `P08-BE-06` Support retries and reuse of successful assets.

## QA

- [x] `P08-QA-01` Validate MIME, signatures, size, private storage and signed URL expiry.
- [ ] `P08-QA-02` Evaluate Nepali pronunciation and fallback. _Tooling done (Devanagari pronunciation rules, mock fallback); a person still needs to listen to real ElevenLabs output._
- [ ] `P08-QA-03` Confirm commercial rights and provider terms. _Needs a person to review the ElevenLabs and image provider terms for the account in use._

## Acceptance criteria

- [x] AC-08.1: Voiceover generated from script version.
- [x] AC-08.2: Assets stored in object storage and linked to content.
- [x] AC-08.3: User can upload and reuse media.
- [x] AC-08.4: Secrets never reach browser.

## Implementation notes

- Prisma: `Asset` (kind, origin, status, private storage key, MIME, size, checksum, dimensions or duration,
  tags, and provenance: provider, model, prompt, voice, licence, source, attribution, generation job and a
  generation key) and `MediaSelection` (which asset each scene of a script version uses; scene -1 holds subtitles).
- `packages/video-core/src/media`: `ElevenLabsVoiceAdapter` (with character timestamps), `OpenAiImageAdapter`,
  deterministic mock voice (WAV) and image (PNG) adapters, `createMediaAdapters` (mocks when no key), subtitle
  cues with VTT and SRT output (two lines of at most 42 characters, no overlaps), whole-word pronunciation rules
  (Unicode-aware) and upload signature sniffing. Provider errors are reduced to safe messages and marked
  retryable or not. No image-to-video provider is wired yet: the `motion` slot is null and Phase 9 animates stills.
- video-worker `video.media`: narration per scene (pronunciations applied to the spoken text only), one visual
  per scene and a timed WebVTT track. Each result is stored privately with provenance. A READY asset with the same
  generation key is reused, so retries and re-runs do not pay twice. Visuals the user uploaded are kept unless
  `regenerate` is set.
- API: `POST /assets/upload-url` (allowlisted MIME, per-type size cap, 15-minute signed PUT),
  `POST /assets/confirm` (size must match, the first bytes must match the declared type; otherwise the object is
  deleted and the asset marked FAILED), `GET /assets` (filters: kind, origin, tag, title search, project, item),
  `GET|PATCH|DELETE /assets/:id` (assets in use cannot be deleted), `GET /voices`,
  `POST /script-versions/:id/media/generate` (traceable versions only; factual content needs its verification
  snapshot to still be current), `GET /script-versions/:id/media` and `PUT /script-versions/:id/media/:scene/:role`.
- Signed URLs last 10 minutes and are refreshed by the web app; keys, bucket names and provider secrets never
  reach the browser (AC-08.4).
- Web: Media Library (`/media`: filters, upload with a rights confirmation, preview, provenance, tags, download,
  delete) and Media Studio (`/content/:id/media`: voice, pace, pronunciations, what to generate, per-scene
  previews, and swapping any scene's visual or narration for a library asset or a new upload).

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
