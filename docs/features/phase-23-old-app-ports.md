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
- [x] **P23-04 Kids voices and voice outages.** Account voices meant for children are marked and
      listed first ("Kids voices" group). "More kids voices…" searches the ElevenLabs voice library
      for the video's language (free-to-use voices only, recognised by name and description;
      English ones when the language has none), with samples and "Use this voice", which adds it
      to the account and selects it. Only listed voices can be added (`GET /voices/kids`,
      `POST /voices/kids/add`). Autopilot narrates kids rhymes with a kids voice and other videos
      with a regular one. During a provider outage the last voice list is served (`stale`), and
      without one the error says the provider is unreachable, never that a key is missing.
- [x] **P23-05 Claim-safe media.** Stock photos are public domain only: Openverse is searched
      with `license=cc0,pdm`, Flickr left out (its marks are often wrong), and each result's
      license is checked again before use. Credits stay as a courtesy. Camera motion on photo
      scenes was already in the rebuild (template motion), so it needed no port.
- [x] **P23-06 Optional fact check** (owner decision, 7 Dec). `ContentItem.factCheck`, off by
      default for new videos ("Check facts against sources" on New video and on the video page;
      `factCheck` on create and PATCH). Off: the gate answers `path: UNCHECKED`, no research or
      verification is needed, and the AI writes under `CAREFUL_FACT_RULES` (only well-known facts,
      rounded numbers, no invented sources, never claims a fact was checked); facts are not traced to
      claims, while safety, rules and originality checks still run. On: the gate, the worker's
      snapshot check and media's re-check are exactly as before. Existing videos were switched on by
      the migration, so nothing already made changes path.
- [x] **P23-07 Autopilot retries passing failures** by itself. When a script, media or render
      job runs out of its own tries on a busy, rate-limited or unreachable provider (the worker's
      `retryable` errors), the stored error is marked `(temporary)` (`markTemporary` in
      `@uvs/queue`). Autopilot then tries that step again after 2, 10 and 30 minutes, saying when
      ("This usually passes: autopilot tries the script again by itself in about 8 minutes"), and
      after three tries leaves it to the person. Other failures (bad input, validation, FFmpeg)
      are never retried on their own.
- [x] **P23-08 Fact check follows the prompt** (number of facts asked for, the subject).
      `requestedCount` reads "5 facts about cats", "top 10 …", "seven ways …" and Nepali
      ("५ वटा तथ्य", "पाँच उपाय"). The writer is told to give exactly that many POINT scenes and key
      points on the named subject, and never to invent one to reach the number; the offline writer
      takes that many verified facts and says in suggestions when there are too few.
- [x] **P23-09 Fair job queue**: short steps never wait behind long renders. Renders have their
      own `render` queue; the video worker runs it beside the `video` queue (media, reference
      analysis), each with its own job limit (`RENDER_WORKER_CONCURRENCY`, default 1). Renders
      queued before the change still finish on the video queue.
- [x] **P23-10 Download names and spoken-word timing.** Downloads are named after the video
      (`why-cats-purr-r2.mp4`, `…-r2-landscape-1080.mp4`, `…-r2-thumbnail.jpg`, `…-r2.srt`).
      Captions follow the voice's own word timings where the provider gives them (ElevenLabs,
      Azure) and are shared by length otherwise (espeak-ng); burned-in words light up as spoken.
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
- P23-04: API `voices.e2e-spec.ts` (kids first, stale list, outage message, library list and
  English fallback, only listed voices added, voice choice for autopilot); `video-core` media
  tests (library filters: free, language, kids words; https-only samples; full library message).
- P23-07: API `autopilot.e2e-spec.ts` (waits, retries, longer waits, stops after three; the
  sweep does nothing early) and `retry.spec.ts` (`retryDecision`); `@uvs/queue` marker test;
  the media worker test now expects the mark.
- P23-06: API `scripts.e2e-spec.ts` (off by default, UNCHECKED path, gate back when switched
  on); content worker (script written without a snapshot only when off); `ai-core` (careful rules
  in the prompt, claim ids still checked); `verification-core` (no tracing when off, safety kept).
  The strict-path tests now ask for `factCheck: true`.
- P23-05: `video-core` free providers (search parameters, a CC BY result skipped).
- P23-03: `ai-core` `failover.test.ts` (hand-over, cooldowns, all busy, cancel, factory order,
  Claude request shape and errors); content-worker config.
- P23-11: `apps/api/test/autopilot.e2e-spec.ts` (lost steps released, retried once, lost render fails its video).
