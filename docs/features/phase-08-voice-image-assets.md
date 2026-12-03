# Phase 8 — Voice, image and asset generation

| Field           | Value                                                                |
| --------------- | -------------------------------------------------------------------- |
| Branch          | `feature/phase-08-voice-image-assets`                                |
| Priority        | P0                                                                   |
| Epic            | US-EPIC-07 Media Generation                                          |
| Depends on      | [Phase 7](phase-07-script-studio.md)                                 |
| PRD reference   | [PRD](../requirements/PRD.md) §7, §12 Asset, §13 Assets, §15 uploads |
| Main code areas | apps/video-worker, packages/storage, packages/video-core             |
| Status          | Not started                                                          |

**Goal:** Generate narration and visuals through replaceable providers.

## Frontend

- [ ] `P08-FE-01` Build asset generation controls and Media Library.
- [ ] `P08-FE-02` Support upload, preview, tags, selection and reuse.
- [ ] `P08-FE-03` Add voice selection/pronunciation controls and provenance display.

## Backend/workers

- [ ] `P08-BE-01` Implement Asset model and signed upload/confirm APIs.
- [ ] `P08-BE-02` Integrate ElevenLabs adapter.
- [ ] `P08-BE-03` Integrate image and image-to-video adapters.
- [ ] `P08-BE-04` Store provider/model/prompt/source/license/generation metadata.
- [ ] `P08-BE-05` Generate timed subtitles.
- [ ] `P08-BE-06` Support retries and reuse of successful assets.

## QA

- [ ] `P08-QA-01` Validate MIME, signatures, size, private storage and signed URL expiry.
- [ ] `P08-QA-02` Evaluate Nepali pronunciation and fallback.
- [ ] `P08-QA-03` Confirm commercial rights and provider terms.

## Acceptance criteria

- [ ] AC-08.1: Voiceover generated from script version.
- [ ] AC-08.2: Assets stored in object storage and linked to content.
- [ ] AC-08.3: User can upload and reuse media.
- [ ] AC-08.4: Secrets never reach browser.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
