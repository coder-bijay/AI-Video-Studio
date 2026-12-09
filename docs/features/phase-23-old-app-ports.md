# Phase 23: Features brought over from the earlier app

**Status:** In progress · **Branches:** one `feature/…` branch per item, merged to `main` in order ·
**Depends on:** 4, 6, 8, 9, 15

The earlier app (kept as `rebuild/main-backup-2026-12-09`) had features built on 6–9 Dec that the
rebuild did not have yet. Its branches cannot be merged as they are: they change files the rebuild
replaced. Each feature is rebuilt here on the new code, with tests. Features the rebuild already has
in its own form (pasted scripts as `EXACT_BRIEF`, idea expansion as `IDEA`/`BRIEF`, generated music
with ducking, autopilot) are not ported again.

## Tasks

- [x] **P23-01 Long pasted scripts and clear form errors.** Messages, ideas and brief scripts take up
      to 20,000 characters (`PROMPT_MAX`), and the whole text reaches the model. A rejected form says
      what is wrong ("Script: Too long (at most 20,000 characters)") instead of "Request validation
      failed"; the message box counts characters near the limit.
- [x] **P23-02 Watermark.** Optional text (up to 40 characters, drawn by libass) or one of the
      owner's images as a logo (14 % of the width, overlaid), bottom left or right, 70 % opaque,
      below the captions, for the whole video. A render can choose its own, none, or leave it out to
      use the project default (`settings.watermark`), which autopilot renders also get. A logo must
      be the owner's ready image: the API checks it when saving and rendering, the worker again.
- [x] **P23-03 AI failover.** Every text AI with a key is used in order: OpenAI, each Gemini model
      (`GEMINI_MODELS`, default the two free flash models), then Claude (`ANTHROPIC_API_KEY`,
      `claude-opus-5-5` through the official SDK, structured output, server-side refusal fallback).
      A rate-limited provider sits out 1 minute, a rejected key 1 hour, an outage 30 seconds;
      `AI_PROVIDER` moves one to the front. When all fail, the job is told plainly and retried.
- [ ] **P23-04 Kids voices and voice outages.** Kids voices in the picker; a provider outage is not
      reported as a missing key.
- [ ] **P23-05 Claim-safe media.** Public-domain photos only (CC0 / public domain mark); camera
      motion on photo scenes.
- [ ] **P23-06 Optional fact check** (owner decision, 7 Dec), off by default; when on, the gate is
      unchanged.
- [ ] **P23-07 Autopilot retries passing failures** (busy or rate-limited providers) by itself.
- [ ] **P23-08 Fact check follows the prompt** (number of facts asked for, the subject).
- [ ] **P23-09 Fair job queue**: short steps never wait behind long renders.
- [ ] **P23-10 Download names and spoken-word timing.**
- [x] **P23-11 No step shows "working" forever.** A step that made no progress for 10 minutes and
      that no queue holds any more (its worker died or ran out of memory, or Redis lost its data) is
      marked failed with a plain reason, and so is the video or research report it was making
      (`releaseLostJobs`, run before each autopilot sweep). Autopilot tries such a step once more by
      itself; lost again, it stops and says why. Nothing is released while Redis cannot be read.

## Tests

- P23-01: `packages/validation/src/limits.test.ts` (limits and plain error messages).
- P23-02: `video-core` render tests (ASS mark style and corner, logo pixels in the right corner);
  `video-worker` render handler (text, own logo, another owner's logo refused); API videos e2e
  (project default, own choice, none, foreign logo refused on save and render, text length).
- P23-03: `ai-core` `failover.test.ts` (hand-over, cooldowns, all busy, cancel, factory order,
  Claude request shape and errors); content-worker config.
- P23-11: `apps/api/test/autopilot.e2e-spec.ts` (lost steps released, retried once, lost render fails its video).
