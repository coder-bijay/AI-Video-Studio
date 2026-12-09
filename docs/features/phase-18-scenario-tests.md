# Phase 18: Live scenario tests for the eight video types

**Status:** Done · **Branch:** `feature/phase-18-scenario-fixes` · **Depends on:** 15, 16, 17

Every video type you asked for was run end to end through the real API and workers: classified by
the understanding job (never set by hand), researched and verified when factual, then script →
media → render, both with autopilot and step by step. Each finished video was checked for hook, CTA,
scenes, sound effects, music, a playable MP4 with audible sound, and valid SRT files. A second script
ran 40 edge cases. The scripts are in `infrastructure/scripts/scenarios/`.

## Results

| Run                    | First run      | After fixes  |
| ---------------------- | -------------- | ------------ |
| 8 scenarios, autopilot | 110 / 116 pass | all pass     |
| 8 scenarios, manual    | (not reached)  | all pass     |
| Edge cases             | 37 / 38 pass   | 40 / 40 pass |

## Bugs found and fixed

- [x] **P18-AI-01** A bedtime story about a cat "who wants to learn to swim" was classified MIXED
      (because of "learn") and came out as a facts video ("Here is what the evidence says…").
      "Learn to …" as a plot no longer counts as teaching; "learn about", "teaches kids how",
      "facts", "science", "history" still do.
- [x] **P18-AI-02** MIXED ideas (stories that teach real facts) are now told as a story with the
      verified facts inside, instead of a plain facts list.
- [x] **P18-AI-03** Rhymes, nursery rhymes, lullabies and sing-alongs are recognised as creative
      (songs and poems are not: "best songs of 2024" states facts). Nepali story words (कथा,
      कहानी, बालगीत…) are recognised too.
- [x] **P18-AI-04** BRIEF with steps stopped with errors: a short step ("Step 1: Neck rolls") was linked
      to a longer verified claim it does not state, and the step number "1" counted as an unsupported
      fact. A step is now linked only when it says most of the claim, and list labels ("Step 2:",
      a leading "3.") are not treated as facts. Ranks such as "#1" or "No. 1" still are.
- [x] **P18-AI-05** EXACT_BRIEF ignored the CTA you gave and had no sound effects. Your CTA is now shown
      on screen at the end (not spoken, so the narration stays word for word) and the opening and
      closing scenes get effects (off when you turn effects off).
- [x] **P18-AI-06** PRODUCT videos now show the product link on screen in the last scene (it was only
      in the description).
- [x] **P18-BE-01** A Nepali idea got an English script: classification forced the item's first
      language, and scripts always used the project default. Now the language the request is written
      in leads (when the project has it enabled), and scripts default to the item's language.
- [x] **P18-BE-02** Creating or editing an item with unknown fields (for example `contentType`) is
      now refused instead of silently ignored, so no client can believe it set the type.

## New: your own pages as research sources

- [x] **P18-BE-03** Research accepts up to five of your own links (product page, shop or official
      site). They are fetched first through the same safe fetcher, with the same checks as search
      results, and are labelled "your link". A product video's link is added automatically. The PRD
      already prefers official manufacturer pages. Video-site links are still refused as evidence.
- [x] **P18-FE-01** Research Studio has a "Your own pages to read" field.

## Still open

- Personal videos (your trip photos, your shop's opening) are classified as factual and the gate
  needs at least one verified fact; such videos can be stuck. See open question 17.
