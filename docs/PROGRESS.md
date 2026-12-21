# Progress log

All work is pushed under `rebuild/*` branches; `rebuild/develop` holds every merged phase.
Questions waiting for you: [OPEN-QUESTIONS.md](OPEN-QUESTIONS.md).

## Done

| Phase | What                                                                                                                                                                                                              | Branch |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 0–8   | Foundation, auth, projects, rules, chat, research, verification gate, scripts, voice/images/assets                                                                                                                | merged |
| 9     | Video rendering (template, AI animation, hybrid), technical checks, Video Studio                                                                                                                                  | merged |
| 10    | Review & approval bound to the exact revision and checksum; publishing guard; Review page                                                                                                                         | merged |
| 11    | Social accounts: encrypted tokens, OAuth with PKCE, health checks, Integrations page                                                                                                                              | merged |
| 12    | Publishing: per-account jobs, idempotency, time-zone scheduling, retries without duplicates, publish panel and history                                                                                            | merged |
| 13    | Dashboard, notifications bell, usage and estimated cost per project and job, queue and job metrics, dead-letter retry                                                                                             | merged |
| 14    | Per-service deploys with rollback, security scans, route security sweep, backups and a tested restore, retention, key rotation, smoke test, runbooks                                                              | merged |
| 15    | Six video types, original music, effects and shades, SRT downloads, autopilot to review, video-type wizard and brief editing ([details](features/phase-15-video-modes.md))                                        | merged |
| 16    | Originality check: scripts that copy source text are flagged, and long copies block production ([details](features/phase-16-originality.md))                                                                      | merged |
| 17    | Progress stepper, automatic classification of form-made ideas, phone layout fixes, full UI flow test ([details](features/phase-17-ui-polish.md))                                                                  | merged |
| 18    | Live scenario tests of all eight video types (automatic and manual) and 40 edge cases; 8 bugs fixed; your own pages as research sources ([details](features/phase-18-scenario-tests.md))                          | merged |
| 19    | Social channels per project (connect, share, pre-select, enforced when publishing) and the platform setup guide ([details](features/phase-19-project-social-accounts.md))                                         | merged |
| 20    | Deployment on your Vercel + Render setup (free plan, all-in-one backend), free providers (Gemini, espeak-ng voice, credited Openverse photos) with paid upgrades ([guide](deploy-vercel-render.md))               | merged |
| 21    | Spec tables read as evidence, every figure in a claim must match (fixed a false "verified" on a shared model number); first-login reset from the Render dashboard; KTM 250 Adventure run from live official pages | merged |
| 22    | One revision in several formats (e.g. 9:16 + 16:9), approved together; each file checksummed and chosen per post ([details](features/phase-22-multi-format.md))                                                   | merged |
| 23    | Features from the earlier app, rebuilt on the new code one by one ([details](features/phase-23-old-app-ports.md))                                                                                                 | merged |

## In progress

- Nothing. What is left needs you: see "Next" and [OPEN-QUESTIONS.md](OPEN-QUESTIONS.md).

## Deploy readiness (checked on 9 Dec 2026)

The production images were built with the real Dockerfiles and run together with Docker Compose
(API in strict production mode, migrations on an empty database). The smoke test passed in 72 s
(chat → gate → research → script → media → render → approval → autopilot), and the web app logged
in and played the video in a browser. This found and fixed two bugs that would have broken every
deploy:

- **Images pinned Node 22.12**, on which the password-hashing library (argon2) crashes. Now 22.23,
  the version used in development and tests.
- **The web image proxied the API to `localhost`** instead of `api:4000`, so sign-in failed: Turbo
  dropped `API_INTERNAL_URL` during the build. It is now declared for the web build.

CI now also runs on `rebuild/**` pushes, so these branches get the same checks and image builds as
`main` and `develop` (before, they were never built by CI).

Not checked here: the video-worker runtime image, because this sandbox cannot reach Debian's package
mirrors to install FFmpeg and Chromium. Its build stage passed, and CI builds the full image.

**To deploy** (needs you): choose hosting (open question 11), add the deploy secrets to the
`production` environment on GitHub (question 13), then merge `rebuild/develop` into `main`
(question 12). Each push to `main` deploys the changed services.

## Next

- Requirements coverage is written up in [REQUIREMENTS-COVERAGE.md](REQUIREMENTS-COVERAGE.md): every PRD
  acceptance criterion and each of your 8 requirements, with the code and the tests behind it.
- Deployment: waiting for your hosting choice and secrets (open questions 11–13).

## Suggested new features

These are my suggestions. ✅ means done, 🔨 means being built now, and anything unmarked is waiting
for your go-ahead.

1. ✅ **Background music and sound effects**: original music with ducking under narration, plus
   effects at scene starts (Phase 15).
2. ✅ **SRT export** next to WebVTT (Phase 15), and word-highlight captions.
3. ✅ **Brand kit** per project: logo watermark, colours, fonts, intro and outro cards (P24-08).
4. ✅ **Presets per video type**: the six video types with their own writers, music and looks (Phase 15).
5. ✅ **Originality check**: scripts are compared with their source text; long word-for-word copies
   are flagged, and very long ones block production (Phase 16). Comparing with other people's
   videos would need a licensed lookup service (see open questions).
6. ✅ **Autopilot** (new): script → media → render on its own, stopping at review (Phase 15).
7. ✅ **A/B hooks** (script studio → Hook options): generate 2–3 hook variants per script and render short previews.
8. ✅ **Multi-format export** (Phase 22): render 9:16, 1:1 and 16:9 from one timeline in one click.
9. ✅ **Content calendar** (Publishing → Calendar): a scheduled-posts calendar across platforms.
10. ✅ **Post-publish analytics** (Publishing page): views and likes pulled back from each platform.
11. ✅ **Content package** (script editor): the whole video plan and its posting text as one document (P24-09).
12. ✅ **Best part of your clips** (P24-10): uploaded footage starts at its best moment, or where you choose.
13. ✅ **Long videos** (P24-11): up to ten minutes, with chapters, inside 512 MB of memory for the join.
14. ✅ **A video a day** (P24-12): give each Auto video its own start time and the site makes them in turn.
15. ✅ **Shorts in the app** (Phase 25): cut vertical clips from whole scenes of any finished video.
16. **Team roles** (editor, reviewer, publisher) with approval by a different person than the editor.
