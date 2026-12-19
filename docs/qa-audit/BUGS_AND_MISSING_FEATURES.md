# 04 · Bugs and missing features

Severity: **Critical** (data loss, security breach, whole flow down) · **High** (a main flow gives a
wrong result or wastes paid credits) · **Medium** (a flow breaks under specific conditions, or a
security hardening gap) · **Low** (cosmetic, inconsistency, tooling).

## Bugs found and fixed in this audit

| ID     | Severity | Module             | Summary                                                                                                                                                                                                                                          | Fixed | Retest |
| ------ | -------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- | ------ |
| BUG-01 | High     | Scripts            | Pressing Generate twice at once started two script jobs (two AI calls, two versions)                                                                                                                                                             | Yes   | PASS   |
| BUG-02 | High     | Rendering          | Pressing Render twice at once queued two renders (two revisions)                                                                                                                                                                                 | Yes   | PASS   |
| BUG-03 | High     | Jobs / rendering   | Cancelling a render did not cancel it; cancelling a queued render blocked the item forever                                                                                                                                                       | Yes   | PASS   |
| BUG-04 | Medium   | Settings / API     | Two first requests of a new user at once failed with a 500                                                                                                                                                                                       | Yes   | PASS   |
| BUG-05 | Medium   | Config (API)       | `COOKIE_SECURE=` from `.env.example` crashed the API at start-up                                                                                                                                                                                 | Yes   | PASS   |
| BUG-06 | Medium   | Config (workers)   | `S3_REGION=` (or `S3_FORCE_PATH_STYLE=`) blank crashed the video and publishing workers                                                                                                                                                          | Yes   | PASS   |
| BUG-07 | Medium   | Web (phone/tablet) | Every video page scrolled sideways on phones (244 px) and tablets (70 px)                                                                                                                                                                        | Yes   | PASS   |
| BUG-08 | Low      | Web (dashboard)    | Long titles in "Needs your review" widened the dashboard on phones (79 px)                                                                                                                                                                       | Yes   | PASS   |
| BUG-09 | Medium   | Security (web)     | Pages had no anti-framing headers: the sign-in page could be framed (clickjacking)                                                                                                                                                               | Yes   | PASS   |
| BUG-10 | Medium   | Script studio      | Unsaved script edits were lost without a warning on refresh or tab close                                                                                                                                                                         | Yes   | PASS   |
| BUG-11 | High     | Rendering          | Found in the independent review. A cancelled render still waiting in the queue blocked new renders (409) until the worker reached it, and a render whose worker died twice stayed "rendering" forever, so the item could never be rendered again | Yes   | PASS   |
| BUG-12 | Low      | Review page        | Scenes showed their start time as a bare "0.0 s", "5.5 s", which reads as a length                                                                                                                                                               | Yes   | PASS   |
| QA-01  | Low      | Test scripts       | Scenario check did not accept the newer `NURSERY` music mood for kids' rhymes                                                                                                                                                                    | Yes   | PASS   |

### BUG-01 — duplicate script generation

- **Expected:** one Generate press = one script job, one AI call, one new version.
- **Actual:** two presses within a few hundred ms both returned 202, two jobs ran, two versions were
  written (`AUTO-E13`: "two jobs …, 2 script versions"). Each costs AI quota (Gemini free allowance).
- **Root cause:** `ScriptsService.generate` (`apps/api/src/scripts/scripts.service.ts`) checked for a
  running job, then awaited the gate and a context snapshot, then created the job: a wide
  check-then-act window.
- **Reproduce:** `Promise.all` two `POST /content-items/:id/scripts/generate` on a fiction item.
- **Fix:** lock the item row (`update … status SCRIPTING`) inside the transaction, re-count active
  jobs there and refuse with `409 SCRIPT_IN_PROGRESS`. The second request waits for the first to
  commit and then sees its job.
- **Regression test:** `apps/api/test/scripts.e2e-spec.ts` "starts one script when Generate is
  pressed twice at once" (3 parallel calls → `[202, 409, 409]`, 1 job). Fails on the old code.

### BUG-02 — duplicate renders

- **Expected:** one render per content item at a time (`RENDER_IN_PROGRESS`).
- **Actual:** two parallel `POST /script-versions/:id/videos` both returned 202 and rendered revisions
  N and N+1 (`AUTO-E14`).
- **Root cause:** the busy check ran outside the create transaction
  (`apps/api/src/videos/videos.service.ts`). The unique revision index made one insert fail, and the
  existing retry then created the next revision instead of refusing.
- **Fix:** the busy check also runs inside the transaction, so the retry after the unique-index clash
  sees the first render and refuses with 409.
- **Regression test:** `apps/api/test/videos.e2e-spec.ts` "queues one render when Render is pressed
  twice at once" (3 parallel → `[202, 409, 409]`, 1 video, 1 queued job).

### BUG-03 — cancel did not cancel

- **Expected:** `POST /jobs/:id/cancel` stops the work and nothing is published as finished.
- **Actual (runtime, `AUTO-E15` before the fix):** "cancel returned 200 (CANCELLED), but the job ended
  SUCCEEDED and the video READY". Reading the code showed a worse case: a render cancelled while still
  queued was skipped by the worker, but its video stayed `QUEUED` forever, and every later render of
  that item was refused with "A video for this content is already rendering".
- **Root cause:** workers only checked for `CANCELLED` when a job started, and wrote `SUCCEEDED`
  unconditionally at the end (`render.ts`, `media.ts`, `script.ts`).
- **Fix:** the render worker closes a cancelled video as `FAILED: Cancelled` (when skipped, and when
  cancelled mid-render, before anything is stored) and puts the item back to review/draft. Media and
  script jobs no longer overwrite `CANCELLED` with `SUCCEEDED`.
- **Regression tests:** `apps/video-worker/src/handlers/render.test.ts` (2 tests, both fail on the
  old code); `AUTO-E15` now: "cancel 200; job CANCELLED; video FAILED".
- **Still open:** there is no Cancel button in the UI (OPEN-06).

### BUG-04 — 500 on the first requests of a new user

- **Actual:** with three requests at once on a fresh account, one failed with
  `Unique constraint failed on WorkspaceSettings_pkey` → 500 (found while testing BUG-01).
- **Root cause:** Prisma `upsert` is not atomic across two concurrent inserts
  (`apps/api/src/settings/settings.service.ts`).
- **Fix:** on `P2002`, run the upsert again (it then reads the row the other request created).
- **Retest:** the parallel tests above, 10 runs in a row, 0 failures.

### BUG-05 / BUG-06 — blank settings crash start-up

- **Actual:** `pnpm dev` copies `.env.example`, which contains `COOKIE_SECURE=`. The API refused to
  start: `COOKIE_SECURE: Invalid option: expected one of "0"|"1"|"true"|"false"`. With `S3_REGION=`
  blank, the video and publishing workers crashed with `Error: Region is missing` before reaching the
  "no bucket → keep files in the database" path. On Render, a blank value added in the dashboard
  would do the same.
- **Fix:** blank means "not set" for `COOKIE_SECURE`, `S3_REGION` (default `us-east-1`) and
  `S3_FORCE_PATH_STYLE` (`apps/api/src/config/app-config.ts`, `packages/config/src/index.ts`).
- **Regression tests:** `apps/api/src/config/app-config.spec.ts` parses the real `.env.example`
  (fails on the old code); `packages/config/src/index.test.ts` blank S3 lines.

### BUG-07 / BUG-08 — sideways scrolling on phones

- **Actual:** on a 390 px phone, `/content/:id` (and its Script, Media, Video, Review tabs) scrolled
  244 px sideways; 70 px on an 820 px tablet. The dashboard scrolled 79 px when a review title was long.
- **Root cause:** the step tabs sit in an `overflow-x-auto` nav, but each tab's absolutely positioned
  screen-reader label had no positioned ancestor inside the nav, so it escaped the scroll box and
  widened the page. On the dashboard, grid items kept their content width (`min-width: auto`).
- **Fix:** `relative` on the tab nav (`apps/web/src/app/(app)/content/[id]/layout.tsx`); `min-w-0` on
  dashboard grid items and truncation of long titles (`apps/web/src/features/operations/dashboard.tsx`).
- **Retest:** UI pass, 4 sizes × all pages: no horizontal overflow.

### BUG-09 — pages could be framed

- **Actual (live):** `GET /login` on Vercel returned only HSTS: no `X-Frame-Options`, no
  `frame-ancestors`, no `X-Content-Type-Options`. The API (helmet) was fine.
- **Fix:** `headers()` in `apps/web/next.config.ts` for every page: `X-Frame-Options: DENY`,
  `Content-Security-Policy: frame-ancestors 'none'`, `nosniff`, `Referrer-Policy`,
  `Permissions-Policy`. API routes are left to helmet.
- **Retest:** local build, headers present on `/login` and `/dashboard`; app pages still load.

### BUG-10 — unsaved edits lost

- **Fix:** the script studio warns before the page unloads while the draft differs from the saved
  version (`apps/web/src/features/scripts/script-studio.tsx`).

### BUG-11 — a cancelled or dead render blocked the item (found by the independent review)

- **Steps:** pause the render worker, press Render, cancel the job, press Render again. Separately:
  kill the video worker twice during one render.
- **Expected:** the new render is accepted; a render that cannot finish ends FAILED and the item can
  be rendered again.
- **Actual (before):** `409 RENDER_IN_PROGRESS` until the worker reached the cancelled job. The render
  killed twice was set aside (job FAILED), but its video stayed RENDERING and the item PRODUCING, so
  with the BUG-02 lock it could never be rendered again.
- **Actual (after):** new render `202`; the killed render ends `FAILED` with the "set aside" message,
  the item returns to draft, and a new render is accepted (`review.mjs` R-01, killed-twice run).

## Open issues (not fixed here)

| ID      | Severity | Module              | Issue                                                                                                                                                                                                                                                                                                                                          | Why not fixed                                                                                                                                                                                                              |
| ------- | -------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OPEN-01 | High     | Pictures (config)   | Without `CLOUDFLARE_ACCOUNT_ID`/`CLOUDFLARE_API_TOKEN` or an OpenAI image key, every picture is a generic landscape (sky, hills, city, dunes) picked by keywords. A "parrots for children" video shows a night sky, a city skyline and a desert, never a parrot. The audit prompt's "image matches the scene" fails.                           | Mitigated (PR 47): free in-house art now draws the subject (bird, bee, fish, cat, car, rocket…). A Cloudflare key still gives richer pictures                                                                              |
| OPEN-02 | High     | Live operations     | Live job history (read in your browser): 39 failed jobs in 7 days and **no render has ever succeeded**. Errors: "No AI provider could answer: HTTP 404" (retired Gemini model, fixed by PR 44) and "Could not be queued" (no storage before PR 43). Both fixes are deployed since 15 Dec ~02:10 UTC, but no video has been made on live since. | Needs a signed-in live run (see E2E-LIVE)                                                                                                                                                                                  |
| OPEN-03 | Medium   | Auto mode (offline) | The keyless writer makes a 19.5 s video when 60 s is asked, and takes the topic literally ("Ever wondered about cinematic educational video about parrots?"); it reads a Nepali prompt as English. It never runs in production (refused there), but every local test uses it.                                                                  | Fixed (PR 48): the offline writer fills the asked length with viewer questions (never facts) and drops style words ("cinematic educational video about parrots" → "parrots"). Nepali is used when the project lists Nepali |
| OPEN-04 | Medium   | Natural voice       | espeak-ng (the free fallback) sounds robotic; natural voices need Azure (free F0), Gemini TTS or ElevenLabs keys.                                                                                                                                                                                                                              | Needs keys                                                                                                                                                                                                                 |
| OPEN-05 | Medium   | Performance (live)  | Render's free plan sleeps after 15 idle minutes: the first API call took 25.2 s. The video worker runs in the same container, so a long render can also slow the API.                                                                                                                                                                          | Mitigated (PR 47): keep-warm ping every 10 min. Fully fixed only by a paid plan                                                                                                                                            |
| OPEN-06 | Medium   | UI                  | No Cancel button for running jobs (API only).                                                                                                                                                                                                                                                                                                  | Feature work                                                                                                                                                                                                               |
| OPEN-07 | Low      | API consistency     | `POST /projects` silently drops unknown fields (owner stays the caller), while content items refuse them with 400.                                                                                                                                                                                                                             | Fixed (PR 47): new projects refuse unknown fields with 400                                                                                                                                                                 |
| OPEN-08 | Low      | Files               | Signed file links are bearer URLs valid for 10 minutes and carry the storage key (owner id) in base64. Anyone given the link can watch until it expires.                                                                                                                                                                                       | By design for `<video>` playback; document it                                                                                                                                                                              |
| OPEN-09 | Low      | Code                | `components/shell/coming-soon.tsx` is unused.                                                                                                                                                                                                                                                                                                  | Cosmetic                                                                                                                                                                                                                   |
| OPEN-10 | Info     | Test scripts        | `scenarios.mjs` seeds research with SQL for an offline sandbox; with internet access the real research job races it and replaces the seeded sources, so the product scenario (R6) and one manual brief end at the verification gate. The gate is right to stop them.                                                                           | Tooling; documented in the README of the scripts                                                                                                                                                                           |
| OPEN-11 | High     | Data (live hosting) | Videos and uploads are stored inside the free Render Postgres (about 4 MB per video, 1 GB limit: roughly 200–250 videos). Render deletes a free database 30 days after it is created unless it is upgraded, which would remove every project, script and video.                                                                                | Partly mitigated (PR 47): weekly encrypted backup once `DATABASE_URL` and `BACKUP_PASSPHRASE` secrets are set. Still needs a DB upgrade or S3/R2                                                                           |
| OPEN-12 | Medium   | Chat                | "Create content item" on a chat reply can be pressed again after a page reload (the server does not remember which reply made which item). Each press makes another item, and in auto mode each one runs script, media and render again (more AI cost).                                                                                        | Needs a reply → item link (small migration)                                                                                                                                                                                |
| OPEN-13 | Medium   | Rendering (live)    | A render whose worker is killed twice (for example out of memory on a 512 MB plan) is set aside after only 2 tries (BullMQ `maxStalledCount` 1). It now ends FAILED with a clear message and can be retried from Operations, but it is not retried automatically.                                                                              | Hosting size, or a higher stall limit                                                                                                                                                                                      |
| OPEN-14 | Low      | UI                  | Opening another user's (or a deleted) video shows "Something went wrong… Try again" instead of "not found". No data is shown.                                                                                                                                                                                                                  | Cosmetic                                                                                                                                                                                                                   |

## Fixed after the audit (16 Dec)

| ID      | Fix                                                                                                                                                                                                                               |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OPEN-06 | Stop buttons for a script being written and for a render (Script and Video tabs)                                                                                                                                                  |
| OPEN-09 | Unused `coming-soon.tsx` removed                                                                                                                                                                                                  |
| OPEN-12 | One content item per chat reply: pressing "Create content item" again, after a reload or twice at once, returns the same item; the reply card links to it (new nullable column `ContentItem.sourceMessageId`, additive migration) |
| OPEN-13 | A job is set aside only after its worker died three times (`maxStalledCount` 2)                                                                                                                                                   |
| OPEN-14 | Missing or another account's items and projects show "Not found"                                                                                                                                                                  |
| New     | Script step: "You can write the script" notice, "Next: Media" link; Video tab never blank (shows the server's error, "no video yet", or a missing file)                                                                           |

## Found in the browser flow test (17 Dec)

Auto and Manual videos made end to end in Chrome on the local stack (Gemini voice, in-house pictures).

| ID      | Severity | Module                   | Issue                                                                                                                                                                                                                                                                                                              | Status                                                                                                                                                                                                                                                               |
| ------- | -------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FLOW-01 | Medium   | Scripts / AI failover    | Manual script took 97 s and the bar sat at "10%": OpenAI (out of credit) was retried every minute (5 s per try), then two busy Gemini models answered 503 before the third wrote it; nothing logged which AI was slow                                                                                              | Fixed: OpenAI `insufficient_quota` → "account is out of credit", benched 1 h; every AI try is logged with its time (`AI answered` / `AI try failed`); the bar moves +10 % per switch and the job records the AI that answered                                        |
| FLOW-02 | Medium   | Pictures (free)          | The script's "Ginger Cat" was drawn orange, grey and yellow in one video: the in-house art picked the colour from each scene's own prompt hash                                                                                                                                                                     | Fixed: colour from a colour word in the scene, else the characters' descriptions, else the project's seed (`paletteFor`); the drawn-picture cache key includes the look and seed                                                                                     |
| FLOW-03 | Medium   | Pictures (free)          | Captions (bottom safe area, 60–80 %) and the centred title card covered the drawn subject (it stood at 55–84 %)                                                                                                                                                                                                    | Fixed: when a subject is drawn the land is raised and the subject stands in `SUBJECT_BAND` (16–44 %), capped in size for landscape; tested in portrait, landscape and square                                                                                         |
| FLOW-04 | Medium   | Rendering / Google video | A Hybrid render with one Google-video scene ended FAILED ("busy or its allowance is used up", 15 tries): the free Gemini key has no video allowance, so the whole revision was lost                                                                                                                                | Fixed: a scene the video model cannot animate (busy, no allowance, billing off, refused) uses template motion and the render finishes; the reason is stored as `validation.notes` and shown on the Video and Review tabs. No provider configured still fails clearly |
| FLOW-05 | Low      | Voice (ElevenLabs)       | An ElevenLabs account with 0 credits was reported as "The voice provider rejected the API key"                                                                                                                                                                                                                     | Fixed: ElevenLabs' error code is read (`quota_exceeded` → "no credits left", `missing_permissions` → "missing a permission"); body text is never used                                                                                                                |
| FLOW-06 | High     | Rendering / uploads      | A scene using an uploaded JPEG photo made the whole render fail its "pixel format" check (`yuvj420p`): JPEGs are full range and FFmpeg carried the range through `format=yuv420p`                                                                                                                                  | Fixed: scene clips convert to limited range (`scale=out_range=tv,format=yuv420p`) and every encode is tagged `-color_range tv`; regression test renders a full-range JPEG as a still and as a clip                                                                   |
| FLOW-07 | Medium   | Scripts / AI failover    | Found with the new per-try logs: `gemini-3.8-flash` hung for its full 90 s timeout before the next model was tried (script 105 s), and was benched only 30 s so the next job waited again; OpenAI's no-credit answer (`code: credit_balance_exhausted`, `type: insufficient_quota`) was still read as a rate limit | Fixed: one provider waits at most 45 s while others are left (the last keeps its own timeout); a timed-out provider is benched 5 min; OpenAI's `type` is checked for no-credit codes                                                                                 |
| FLOW-08 | Low      | Review / scenes          | After a Google video fallback the Review scene list still said "AI" for that scene                                                                                                                                                                                                                                 | Fixed: a scene that fell back is stored as `TEMPLATE`, so every list shows what was made                                                                                                                                                                             |
| FLOW-09 | Low      | Media picker             | In "Replace visual", clicking a picture did nothing; only the small "Use this" button picked it                                                                                                                                                                                                                    | Fixed: clicking an image picks it too (the button stays for keyboard users)                                                                                                                                                                                          |
| FLOW-10 | Info     | API / logs               | Bare `pg` DeprecationWarning ("client.query() when the client is already executing a query") with no source                                                                                                                                                                                                        | API now logs Node warnings with their stack. Source: Prisma's own `@prisma/adapter-pg` 7.10.1 transaction code, not ours. Harmless on pg 8; `pg` is pinned to `^8` until Prisma fixes it                                                                             |
| FLOW-11 | High     | Rendering (memory)       | Joining scenes opened every clip at once: FFmpeg used 1.3 GB for 4 scenes at 1080×1920 (production image), so a 512 MB server could not finish any 1080p render. A likely cause of failed live renders (OPEN-02, OPEN-13), not confirmed on live                                                                   | Fixed (P24-11): clips are joined one piece at a time; 38 scenes join inside a 512 MB container                                                                                                                                                                       |

## Missing functionality (from the audit checklist)

| Area            | Missing                                                                                                     |
| --------------- | ----------------------------------------------------------------------------------------------------------- |
| Accounts        | Sign-up, password reset, change password in the app, second-user invite                                     |
| Projects        | Duplicate project; delete a content item; custom templates (save/edit/delete)                               |
| Uploads         | Several files at once, drag and drop, progress bar, cancel/retry of an upload                               |
| Editing         | Multi-track timeline (move/trim/split/layer clips, zoom, playhead); custom output size; free text placement |
| Audio           | Use an uploaded track as background music; fade/trim/loop controls; voice pitch                             |
| Captions        | Font size and position; caption export other than SRT                                                       |
| Reference video | Analysis of transitions, visual style, overlays and music (only cuts and pace are measured)                 |
| Jobs            | Cancel button in the UI                                                                                     |
