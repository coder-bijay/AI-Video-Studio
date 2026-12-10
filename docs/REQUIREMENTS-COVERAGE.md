# Requirements coverage

Each requirement is listed with the code that meets it and the tests that prove it. ✅ means built and
tested. 🟡 means built and tested with mock or offline providers; it needs your keys or a decision to run
against the real service. ❌ means not built.

Test paths are short: `api/scripts` means `apps/api/test/scripts.e2e-spec.ts`, and `ai-core/modes` means
`packages/ai-core/src/scripts/modes.test.ts`. The full system is also exercised end to end by
`infrastructure/scripts/smoke-e2e.mjs` (chat → research → verify → script → media → render → approve →
publish, plus autopilot), and each of your eight video types by `infrastructure/scripts/scenarios/`
(automatic and manual runs, 40 edge cases; Phase 18).

## PRD §19: MVP acceptance criteria

| Requirement                                                                     | Status | Where                                                                                                      | Tests                                                                     |
| ------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Generic projects for unrelated topics, no schema or code changes                | ✅     | `apps/api/src/projects`, `content-items`                                                                   | `api/projects`                                                            |
| Factual, fictional, mixed and educational requests                              | ✅     | `packages/ai-core/src/understanding`                                                                       | `ai-core/understand`, `content-worker/understand`, `api/conversations`    |
| Classify content and extract claims that need verification                      | ✅     | `ai-core/understanding`, `verification-core/claims/extract.ts`                                             | `verification-core/claims`, `api/verification`                            |
| Every factual claim has traceable evidence and a status                         | ✅     | `verification-core/claims/evaluate.ts`, `apps/verification-worker`                                         | `verification-worker/verify`, `api/verification`                          |
| Factual scripts blocked until all mandatory claims pass                         | ✅     | `verification-core/claims/gate.ts`; enforced in the API and again in the worker                            | `api/scripts` (AC-07.1), `content-worker/script`                          |
| Fiction: safety, age-appropriateness, originality and rights checks             | ✅     | `checkScriptSafety`, audience rules, `checkOriginality` (Phase 16); every upload needs a licence statement | `verification-core/originality`, `api/scripts`, `api/rules`, `api/assets` |
| Inspect research, resolve issues, record human review                           | ✅     | `apps/api/src/research`, `verification`; web research and verification screens                             | `api/research`, `api/verification`                                        |
| Structured scenes, English and Nepali, versioning, claim traceability           | ✅     | `ai-core/scripts`, `apps/api/src/scripts`                                                                  | `api/scripts`, `ai-core/scripts`, `verification-core/traceability`        |
| Voice, visuals, AI animation and template motion run asynchronously             | 🟡     | `apps/video-worker/src/handlers/media.ts`, `render.ts`; FFmpeg motion templates                            | `video-worker/media`, `video-worker/render`, `video-core/render`          |
| Preview, edit, regenerate and download videos                                   | ✅     | `apps/api/src/videos`, web video studio (MP4, WebVTT and SRT downloads)                                    | `api/videos`                                                              |
| Approval tied to the exact revision and checksum; new renders need new approval | ✅     | `apps/api/src/approvals/approval-state.ts`                                                                 | `api/approvals`                                                           |
| Publishing needs approval and explicit confirmation; per-platform results       | 🟡     | `apps/api/src/publishing`, `apps/publishing-worker`                                                        | `api/publishing` (AC-12.1–4), `publishing-worker/publish`                 |
| Retries safe against duplicate posts                                            | ✅     | reconciliation in `publishing.service.ts` and the publishing worker                                        | `api/publishing` (P12-QA-02/03), `publishing-core/*`                      |
| Owner-scoped resources, encrypted secrets                                       | ✅     | owner scoping in every service; AES-GCM tokens with key rotation (`apps/api/src/cli/rotate-keys.ts`)       | `api/owner-scope`, `api/security-sweep`, `api/social`                     |

🟡 notes:

- **AI animation** uses a mock image-to-video provider until you pick one (open question 3).
  Template motion (FFmpeg) is real.
- **Publishing** runs in mock mode until the platform apps are approved (open questions 1–2). The
  approval, confirmation, scheduling and retry rules are real and tested.

## Your requirements

| #   | What you asked                                                                                                            | Status | How it is met                                                                                                                                                                                      | Tests                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1   | Idea only: everything generated (script, assets, sounds, music, animation, transitions, final video), automatic or manual | ✅     | IDEA mode writer; original synthesized music and effects; motion and transitions; autopilot runs script → media → render and stops at review. The manual path is the same steps by hand.           | `ai-core/modes`, `api/autopilot`, `video-worker/render`, smoke test autopilot stage   |
| 2   | Full brief with or without assets: use what is given, suggest what is missing                                             | ✅     | BRIEF mode uses your assets in your order; the script lists suggestions for missing shots, CTA and so on.                                                                                          | `ai-core/modes`, `api/video-modes`                                                    |
| 3   | Footage or images to video, with transitions, animation, script and colour shades                                         | ✅     | FOOTAGE mode builds scenes around your media; per-scene shade (warm, cool, vintage, vignette, bright, dusk) and motion.                                                                            | `ai-core/modes`, `video-core/render` (shade test)                                     |
| 4   | Kids rhymes in the style of a YouTube link, with our own avatar, script, dialogue, animation                              | ✅     | KIDS mode writes original verses and dialogue with an original mascot. The link is only stored: the writer sees that a reference exists and your style notes, and nothing is downloaded or copied. | `ai-core/modes`, `api/video-modes`                                                    |
| 5   | Exact brief                                                                                                               | ✅     | EXACT_BRIEF mode follows your scenes word for word and only checks them (safety, timing).                                                                                                          | `ai-core/modes`                                                                       |
| 6   | Product videos (bike, car): script, steps, dialogue, timing, matching voice and music, CTA                                | ✅     | PRODUCT mode: intro, feature scenes, closer look, price (dated), CTA and link scene; energetic music. Specs come only from your input or verified sources.                                         | `ai-core/modes` (product test)                                                        |
| 7   | Every studio tool available to the end user                                                                               | ✅     | Web app: chat, video-type wizard, brief editor, research, verification, Script Studio (hook, CTA, music, shades, effects, speakers), media studio, video studio, review, publishing, dashboard.    | Playwright walkthroughs, smoke test                                                   |
| 8   | Always script, hook, steps, CTA, generated sounds, SRT, original references and truthful content; never copy              | ✅     | Every script has hook, scenes and CTA; music and effects are synthesized (no third-party audio); SRT downloads; factual claims gated; originality check against sources (Phase 16).                | `ai-core/scripts`, `api/videos` (SRT), `verification-core/originality`, `api/scripts` |
| —   | Social accounts per project (for example Kids Science has its own channels)                                               | ✅     | Project Settings → Channels; publishing only to the project's accounts, enforced in the API; setup guide `docs/SOCIAL-SETUP.md`                                                                    | `api/publishing`                                                                      |
| —   | Never commit CLAUDE.md, `.claude/` or `.env`                                                                              | ✅     | Git-ignored; checked before every commit.                                                                                                                                                          | —                                                                                     |
| —   | Push only to `rebuild/*`; never touch `main`                                                                              | ✅     | All pushes go to `rebuild/*` refs.                                                                                                                                                                 | —                                                                                     |

## Not built yet

- ✅ Since built: brand kit (P24-08), multi-format export (Phase 22), karaoke lyrics in song mode
  (Phase 25), content calendar on the Publishing page, public privacy and terms pages, and
  original in-house illustrations instead of stock photos.
- ✅ Word-highlight (karaoke) captions for narration: "Highlight words as they are spoken", on by
  default.
- ✅ A/B hooks: the script writer offers 2–3 other opening lines; "Use this hook" in the script
  studio swaps one in.
- ✅ Post-publish analytics: views, likes and comments read back from YouTube (all three),
  Instagram (likes, comments) and TikTok (with the `video.list` permission), shown on Publishing.
- ✅ Fair job queue: renders run on their own queue, so media never waits behind a render.
- ❌ Originality checks against other creators' videos or songs: needs a licensed service (open
  question 14).

## Limits of this environment

- Live web research could not run here (the sandbox blocks outside sites). The scenario scripts
  classify for real and seed the sources with SQL instead; research with live sources is covered by
  tests with fixed fixtures.
- Personal videos with no checkable facts can be stuck at the gate (open question 17).
- Real voice (ElevenLabs), the script LLM and social platforms need your keys; tests use mock providers
  (no paid calls in CI).
