# 09 · Final QA summary

**Verdict: NOT production-ready yet.** The code is in good shape and every bug found locally is
fixed and covered by tests, but three things stop a production status:

1. **No video has ever been rendered on the live site** (OPEN-02). Fixes for both live failure
   causes are deployed, yet no live run has proved them. A signed-in live run is still BLOCKED.
2. **Pictures do not show the subject** without an image key (OPEN-01). A video about parrots shows
   sky, a city and dunes.
3. **All data sits in a free Render database** that Render deletes 30 days after creation and that
   holds only about 200–250 videos (OPEN-11).

## What was tested

| Area                           | How                                                                       | Result                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Unit + integration suites      | `pnpm turbo run test`, 19 packages                                        | 675 pass (669 before the audit)                                                                   |
| Lint, typecheck, format, build | `pnpm lint`, `typecheck`, Prettier, `pnpm build`                          | Clean                                                                                             |
| Mandatory journeys E2E-01..05  | Real local production builds, every video checked with FFprobe/FFmpeg     | 4 PASS, 1 PASS with PARTIAL parts (see below)                                                     |
| Audit harness                  | 76 API/E2E checks (`infrastructure/scripts/qa-audit/audit.mjs`)           | 69 PASS, 1 PARTIAL, 6 NOT IMPLEMENTED, 0 FAIL                                                     |
| Existing scripts               | Smoke, 8 scenarios × auto/manual, 41 edge cases                           | Smoke pass, 257/257, 41/41                                                                        |
| UI                             | Playwright, 22 pages × 4 screen sizes + signed-out redirects (Chromium)   | 91/91 clean; Firefox/WebKit BLOCKED                                                               |
| Recovery                       | AI provider unreachable; video worker and FFmpeg killed mid-render        | PASS: clear error, retry, render resumed                                                          |
| Security                       | Auth, CSRF, rate limit, owner isolation, uploads, headers, CORS, XSS      | PASS after BUG-09; risks listed                                                                   |
| Independent review             | Real UI click-through, paused worker, render killed twice, link tampering | Found BUG-11/12 (fixed) and OPEN-12..14; see [INDEPENDENT_QA_REVIEW.md](INDEPENDENT_QA_REVIEW.md) |
| Live site (read-only)          | Health, headers, CORS, CSRF, cold start; jobs page while signed in        | Healthy, but 39 failed jobs and 0 renders                                                         |

## Mandatory journeys

| Journey                              | Local                                                                             | Live                                    |
| ------------------------------------ | --------------------------------------------------------------------------------- | --------------------------------------- |
| E2E-01 Auto mode (idea → video)      | PASS, with PARTIAL duration (19.5 s of 60 s, offline writer) and generic pictures | BLOCKED                                 |
| E2E-02 Manual mode                   | PASS                                                                              | BLOCKED                                 |
| E2E-03 Own footage + reference video | PASS for order and pacing; PARTIAL for style (only cuts and pace are analysed)    | BLOCKED                                 |
| E2E-04 Recovery                      | PASS                                                                              | NOT TESTED                              |
| E2E-05 Multi-project / multi-user    | PASS                                                                              | BLOCKED (no second account, no sign-up) |

## Bugs

| Severity | Found | Fixed in this audit            | Open                            |
| -------- | ----- | ------------------------------ | ------------------------------- |
| High     | 7     | 4 (BUG-01, 02, 03, 11)         | 3 (OPEN-01, 02, 11)             |
| Medium   | 12    | 6 (BUG-04, 05, 06, 07, 09, 10) | 6 (OPEN-03, 04, 05, 06, 12, 13) |
| Low      | 6     | 2 (BUG-08, 12)                 | 4 (OPEN-07, 08, 09, 14)         |
| Info     | 1     | 0                              | 1 (OPEN-10, test tooling)       |

Details: [BUGS_AND_MISSING_FEATURES.md](BUGS_AND_MISSING_FEATURES.md) and
[FIXES_IMPLEMENTED.md](FIXES_IMPLEMENTED.md). Every code fix has a test or a recorded check; each automated one fails on the old code and
passes on the new code ([REGRESSION_TEST_REPORT.md](REGRESSION_TEST_REPORT.md)).

## Feature status (from [FEATURE_INVENTORY.md](FEATURE_INVENTORY.md))

| Area                           | Status                                                                   |
| ------------------------------ | ------------------------------------------------------------------------ |
| Sign-in, sessions, sign-out    | PASS                                                                     |
| Sign-up, password reset/change | NOT IMPLEMENTED                                                          |
| Projects and content items     | PASS; duplicate project and delete item NOT IMPLEMENTED                  |
| Auto mode                      | PASS (offline writer); duration PARTIAL; real model BLOCKED locally      |
| Script studio and versions     | PASS                                                                     |
| Manual editing (scenes)        | PASS; multi-track timeline NOT IMPLEMENTED                               |
| Uploads, footage, reference    | PASS; multi-file, drag and drop, progress NOT IMPLEMENTED; style PARTIAL |
| Voice                          | PASS (espeak); natural voices BLOCKED (no keys)                          |
| Pictures                       | FAIL without an image key (OPEN-01); Cloudflare/OpenAI BLOCKED here      |
| AI video model                 | BLOCKED (paid key)                                                       |
| Captions, formats, render      | PASS; caption size/position NOT IMPLEMENTED                              |
| Cancel jobs                    | PASS in the API after BUG-03; no UI button (OPEN-06)                     |
| Publishing                     | PASS with the mock adapter; real platforms BLOCKED                       |
| Owner isolation                | PASS                                                                     |
| Phone/tablet layout            | PASS after BUG-07/08                                                     |

## External dependencies

| Service                                | Needed for                        | State on live                                                                |
| -------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------- |
| OpenAI / Gemini / Anthropic            | Understanding, scripts            | Configured (health "AI configured"); Gemini model fixed by PR 44             |
| Cloudflare Workers AI or OpenAI images | Pictures that match the script    | Unknown; without it pictures are generic                                     |
| Azure / Gemini TTS / ElevenLabs        | Natural voice                     | Unknown; fallback espeak sounds robotic                                      |
| S3 / R2                                | File storage outside the database | Not set; files live in Postgres                                              |
| Render (API + workers + DB + Redis)    | Everything                        | Free plan: sleeps after 15 min (25.2 s cold start), DB deleted after 30 days |
| YouTube, TikTok, Instagram, Facebook   | Publishing                        | Not connected                                                                |

## Health

- Live `/api/v1/health/ready`: database, Redis and storage up, AI configured.
- Live job history: 51 jobs, 39 failed in 7 days ("No AI provider could answer: HTTP 404",
  "Could not be queued", all from before the 15 Dec fixes). No render job has ever run.
- Local: all services ran for the whole audit; worker memory stayed under 400 MB; renders take
  0.45–0.92× the video length.

## What is needed before calling it production-ready

1. Sign in on the live site and make one real video end to end (voice, pictures, render, playback,
   download). This closes OPEN-02 and gives evidence for E2E-01..03 on live.
2. Add an image key (Cloudflare Workers AI's free tier is enough) so pictures show the subject.
3. Move off the free database before it expires: upgrade it, or set `S3_*` (R2 has a free tier)
   so videos stop filling Postgres.
4. Optional: a natural voice key, a Cancel button in the UI, and sign-up/password reset if more
   than one person will use the app.
