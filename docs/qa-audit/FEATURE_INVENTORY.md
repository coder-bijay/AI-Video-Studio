# 02 · Feature inventory

Status after the fixes in this audit, from running each feature locally (and on live where it could be
reached). **PASS** = ran end to end with evidence. **PARTIAL** = works with limits stated.
**NOT IMPLEMENTED** = no code path. **BLOCKED** = needs a key, a service or an account not available
here. **FAIL** = tested and broken. Test ids point to [E2E_TEST_CASES.md](E2E_TEST_CASES.md).

Local providers: text AI = keyless offline writer (no AI key in this sandbox), voice = espeak-ng,
pictures = in-house illustrations, motion = `free` (FFmpeg), storage = Postgres (same as live).

## A. Authentication and users

| Feature                            | Frontend        | Backend                        | Status          | Evidence / note                                                                        |
| ---------------------------------- | --------------- | ------------------------------ | --------------- | -------------------------------------------------------------------------------------- |
| Login                              | `/login`        | `POST auth/login` (+ CSRF)     | PASS            | AUTH-02..05; same error for unknown e-mail and wrong password                          |
| Logout                             | top bar         | `POST auth/logout`             | PASS            | AUTH-08: old cookies refused afterwards                                                |
| Session persistence / page refresh | proxy + refresh | `POST auth/refresh` (rotating) | PASS            | AUTH-06                                                                                |
| Expired / tampered token           | —               | JWT + session check            | PASS            | AUTH-07                                                                                |
| Refresh-token theft (replay)       | —               | reuse detection                | PASS            | AUTH-10: replay after 10 s revokes the session                                         |
| Concurrent sessions                | —               | per-session rows               | PASS            | AUTH-09                                                                                |
| Login rate limit                   | —               | throttler per IP (10/min)      | PASS            | AUTH-15                                                                                |
| Protected routes                   | `proxy.ts`      | 401 on every route but health  | PASS            | AUTH-01, UI signed-out redirects                                                       |
| Profile (display name, time zone)  | `/settings`     | `PATCH users/me`               | PASS            | AUTH-11                                                                                |
| Registration / sign-up             | —               | —                              | NOT IMPLEMENTED | By design (CLI `user:create`, `ADMIN_EMAIL` on deploy). Blocks a second live test user |
| Password reset / change password   | —               | —                              | NOT IMPLEMENTED | Only the CLI or `ADMIN_RESET_PASSWORD` on the server                                   |
| User data isolation                | —               | `ownerId` in every query, 404  | PASS            | ISO-01..05, edge cases "other user", API e2e `owner-scope`                             |

## B. Dashboard

| Feature                                                                                                | Status       | Evidence / note                                                                    |
| ------------------------------------------------------------------------------------------------------ | ------------ | ---------------------------------------------------------------------------------- |
| Loads, stat cards (awaiting approval, verification, scheduled, failures), recent content, running jobs | PASS         | UI pass (4 sizes), ISO-02 (owner-only), PERF-02 (50 concurrent: 0 errors)          |
| Empty states                                                                                           | PASS         | Second user's empty dashboard in the UI pass                                       |
| Phone layout                                                                                           | PASS (fixed) | Long titles in "Needs your review" pushed the page 79 px sideways (BUG-08)         |
| "Total videos / total projects" counters                                                               | PARTIAL      | The dashboard shows attention counts, not totals; totals are on Projects and Usage |

## C. Auto mode (idea → video)

| Feature                                                                                                          | Status                 | Evidence / note                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Idea in chat → intent (type, audience, language, duration, title)                                                | PASS (offline writer)  | AUTO-01; quality of a real model's reading: BLOCKED locally (no AI key), see live                                                     |
| Autopilot script → media → render to review                                                                      | PASS                   | AUTO-02, smoke, 8 scenarios × auto                                                                                                    |
| Script: hook, scenes, narration, visual prompts, CTA, music, SFX, transitions                                    | PASS                   | AUTO-03                                                                                                                               |
| Requested duration                                                                                               | PARTIAL                | AUTO-05: 60 s asked, 19.5 s made by the offline writer (it refuses to pad). Real models get the target in the prompt: BLOCKED locally |
| Pictures that show the subject                                                                                   | FAIL (config)          | Without a Cloudflare or OpenAI image key, pictures are generic landscapes; a parrot video shows a city skyline (OPEN-01)              |
| Captions / SRT                                                                                                   | PASS                   | AUTO-07: cues inside the video, in order                                                                                              |
| Saved and reopened                                                                                               | PASS                   | AUTO-06                                                                                                                               |
| Download                                                                                                         | PASS                   | Every render in this audit was downloaded from its signed link and probed                                                             |
| Edge prompts (empty, short, 20k+, Nepali, mixed, typos, contradictory, multi-topic, unsafe, Japanese, injection) | PASS (handled)         | AUTO-E01..E11. Offline writer: Nepali detected as English (real model: BLOCKED locally)                                               |
| Double click on Generate / Render                                                                                | PASS (fixed)           | AUTO-E13/E14, BUG-01/02                                                                                                               |
| Cancel generation                                                                                                | PARTIAL (fixed in API) | AUTO-E15, BUG-03. No Cancel button in the UI (API only)                                                                               |
| Retry failed step                                                                                                | PASS                   | Autopilot retries temporary failures; dead-letter retry in Operations                                                                 |

## D. Script and content

| Feature                                                                | Status       | Note                                                                |
| ---------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------- |
| Generate script, hook, CTA, titles, description, hashtags              | PASS         | AUTO-03, scenarios                                                  |
| Edit, reorder, duplicate, delete scenes; undo/redo; save → new version | PASS         | MAN-02; UI script studio                                            |
| Regenerate whole script                                                | PASS         | New version; earlier versions kept                                  |
| Rewrite selected paragraph / change tone / audience                    | PARTIAL      | "Quick edits" and copilot instructions; no per-paragraph AI rewrite |
| Change language                                                        | PASS         | English/Nepali per project; translation of the written script       |
| Edited script never reuses old media                                   | PASS         | MAN-03: render refused until the new version has media              |
| Unsaved edits warning                                                  | PASS (fixed) | BUG-10                                                              |

## E. Manual mode

| Feature                                                            | Status          | Note                                                                           |
| ------------------------------------------------------------------ | --------------- | ------------------------------------------------------------------------------ |
| Project title/description, category, languages                     | PASS            | PROJ-01..04                                                                    |
| Exact script word for word (`EXACT_BRIEF`)                         | PASS            | MAN-01, scenarios R5                                                           |
| Output size 9:16, 4:5, 1:1, 16:9 (480–1080 p), 24/25/30 fps        | PASS            | MAN-04 (16:9 + 1:1 + 9:16 at 25 fps, each probed)                              |
| Custom dimensions                                                  | NOT IMPLEMENTED | Presets only                                                                   |
| Per-scene media swap from the library (image, clip, own narration) | PASS            | UP-09                                                                          |
| Music on/off and level, effects on/off, title, burned captions     | PASS            | MAN-06                                                                         |
| Background music from an uploaded file                             | NOT IMPLEMENTED | Music is synthesized in code from a mood; uploaded audio can only be narration |
| Music fade, trim, loop controls                                    | NOT IMPLEMENTED | Automatic ducking under narration only                                         |
| Text overlays                                                      | PARTIAL         | Per-scene on-screen text, title card, end card, watermark; no free positioning |
| Scene preview / whole preview before render                        | PARTIAL         | Planned timeline + per-scene media preview; full preview = rendered revision   |
| Timeline editor (tracks, trim, split, layering, zoom, playhead)    | NOT IMPLEMENTED | Not part of this product's design                                              |
| Concurrent editing (two tabs)                                      | PASS (no loss)  | Every save is a new version; nothing is overwritten                            |

## F. Uploads, raw footage and reference video

| Feature                                                     | Status          | Note                                                          |
| ----------------------------------------------------------- | --------------- | ------------------------------------------------------------- |
| Upload PNG, JPEG, WebP, MP3, WAV, MP4                       | PASS            | UP-01 (signed upload + confirm, stored in Postgres like live) |
| Type allowlist, magic bytes, declared size, path in name    | PASS            | UP-02..04                                                     |
| Library: list, filter, tag, delete; in-use assets protected | PASS            | UP-05, UP-08                                                  |
| `FOOTAGE`: uses the user's own media, in order              | PASS            | UP-07: frame colours follow the uploads red → blue → green    |
| Reference video: length, frame, cuts, pace                  | PASS            | UP-06: 8 cuts at 1 s found exactly; pace FAST                 |
| Reference: transitions/style/music/overlays analysis        | NOT IMPLEMENTED | Only rhythm (cuts and pace) is measured, by design            |
| Multiple files at once, drag and drop, progress, cancel     | NOT IMPLEMENTED | One file per form submit                                      |

## G–J. AI media

| Feature                                                | Status                  | Note                                                                                  |
| ------------------------------------------------------ | ----------------------- | ------------------------------------------------------------------------------------- |
| Picture per scene in the frame size                    | PASS                    | Every render probed at the requested size                                             |
| Pictures that match the script / consistent characters | BLOCKED / FAIL (config) | Needs `CLOUDFLARE_*` or an OpenAI image key; the keyless fallback is abstract scenery |
| Animation (`free` motion)                              | PASS                    | Living-picture moves in every render                                                  |
| AI video model (`gemini`)                              | BLOCKED                 | Paid key                                                                              |
| Voice per scene, voices list, speed                    | PASS (espeak)           | Natural voices (Azure/Gemini/ElevenLabs): BLOCKED, no keys here                       |
| Pitch                                                  | NOT IMPLEMENTED         | Speed only                                                                            |
| Music by mood + synthesized effects, ducking           | PASS                    | Max level −4 to −6 dBFS in every render: no clipping                                  |

## K–O. Timeline, formats, captions, transitions, rendering

| Feature                                        | Status  | Note                                                    |
| ---------------------------------------------- | ------- | ------------------------------------------------------- |
| Render MP4 H.264/AAC, built-in validation      | PASS    | 20+ renders, all probed; no black frames, no clipping   |
| Correct size, fps, A/V length, duration = API  | PASS    | `verifyOutput` checks in AUTO-04, MAN-04/06, UP-07      |
| Scene order follows the script                 | PASS    | MAN-05, UP-07                                           |
| Transitions (cut, fade, slide, zoom)           | PASS    | Per scene in the script; no black frames between scenes |
| Burned captions, word highlight, Nepali glyphs | PASS    | Scenarios (Nepali), MAN-04                              |
| Caption style                                  | PARTIAL | 3 styles + accent colour per project; no size/position  |
| Several formats of one revision                | PASS    | MAN-04                                                  |
| Export history                                 | PASS    | Every render is a numbered revision with its file       |
| Retry failed render                            | PASS    | Worker resumes from finished scenes (worker test)       |

## P–Q. Projects and templates

| Feature                                          | Status          | Note                               |
| ------------------------------------------------ | --------------- | ---------------------------------- |
| Create, rename, search, filter, archive, restore | PASS            | PROJ-01..04                        |
| Duplicate project                                | NOT IMPLEMENTED |                                    |
| Delete a content item                            | NOT IMPLEMENTED | Items can only stay in the project |
| Templates (8 built in) applied to briefs         | PASS            | UI "What are you making?" cards    |
| Save / edit / delete custom templates            | NOT IMPLEMENTED |                                    |
| Rules and audience profiles (versioned)          | PASS            | API e2e `rules`, UI pass           |

## R–U. Publishing, API, UI, performance, security

| Feature                                                                    | Status       | Note                                      |
| -------------------------------------------------------------------------- | ------------ | ----------------------------------------- |
| Approve exact revision + checksum, publish, schedule, retry (mock adapter) | PASS         | Smoke (with publish), edge cases          |
| Real YouTube/TikTok/Instagram/Facebook                                     | BLOCKED      | No app keys, no accounts                  |
| API validation, 404 for other owners, no 500s                              | PASS         | SEC-02/05/07/08, ISO-01                   |
| All pages at 4 sizes, no console/API errors                                | PASS (fixed) | UI pass; phone overflow fixed (BUG-07/08) |
| Firefox / Safari / Edge                                                    | BLOCKED      | Only Chromium available in this sandbox   |
| Security headers on pages                                                  | PASS (fixed) | BUG-09: pages could be framed             |
