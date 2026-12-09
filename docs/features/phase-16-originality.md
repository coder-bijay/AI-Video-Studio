# Phase 16: Originality check

**Status:** Done · **Branch:** `feature/phase-16-originality` · **Depends on:** 7, 15

The PRD (§19) asks for "safety, age-appropriateness, originality and rights checks", and you asked that
videos never copy anyone. Scripts may state facts from sources, but must say them in their own words.

## Tasks

- [x] **P16-CORE-01** `checkOriginality` in `packages/verification-core`: the longest run of identical
      words between each scene and each source excerpt. 12 or more words is a warning; 30 or more is an
      error, which blocks production until the script is rewritten.
- [x] **P16-CORE-02** Wording taken from the verified claims a scene cites is allowed, because the
      traceability check wants factual scenes to follow that wording. Copying beyond it still counts.
- [x] **P16-BE-01** Generated scripts (content worker) and edited scripts (API) are both checked against
      the research report's sources. The `safety.requireOriginality` rule, on by default, controls it.
- [x] **P16-QA-01** Unit tests (word splitting in English and Nepali, thresholds, claim allowance) and an
      API e2e test (a pasted source passage blocks the version; the claim wording does not).

## Acceptance criteria

- **AC-16.1** A scene that repeats 30+ words of a source is a blocking `COPIED_TEXT` issue; 12–29 words
  is a note.
- **AC-16.2** A factual scene that follows its cited claim's wording is not flagged.
- **AC-16.3** The issue appears in Script Studio with the scene number and the source title.

## How it was checked

All 31 scripts in the development database were scanned: none were flagged. Pasting a 26-word source
excerpt into one of them gave one note, as expected.

## Limits

- Only research sources are compared. Fiction and "exact brief" scripts have no sources, so they pass
  this check; they still go through the safety and banned-phrase checks.
- Comparing with other creators' videos, songs or lyrics would need a licensed lookup service (for
  example audio fingerprinting). See `docs/OPEN-QUESTIONS.md`.
