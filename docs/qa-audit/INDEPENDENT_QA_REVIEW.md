# Independent QA review

A second pass over the audit that does not trust its own PASS results. For each risky claim I
re-tested by a **different route** than the first pass: through the real web UI instead of the API,
with the worker paused or killed instead of a clean run, and by tampering with signed links instead
of only using them. Scripts: `infrastructure/scripts/qa-audit/review.mjs` (API and runtime checks)
and the Playwright runs described below. Same local stack as the audit (production builds, files
in Postgres, offline writer, espeak, illustration pictures).

## Verdict

**Not production-ready. I agree with the final summary and found one more High bug, which is now
fixed.** The core loop (idea → script → media → render → review → download) works end to end
locally, including through the real UI. The blockers stay the same: no render has ever been proved
on the live site, pictures don't show the subject without an image key, and the free database will
expire.

## Claims challenged

| Claim in the audit                               | How I re-tested it                                                                                                                              | Result                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| E2E-01: auto mode makes a video "with no clicks" | Real UI in Chromium: sign in, create a project with the form (Animals & nature, Cinematic, 60 s), open Chat, type the parrot prompt, press Send | **Corrected.** The chat reply needs one click on "Create content item". After that, script, media and render ran by themselves (script 04:02:15, media 04:02:30, render 04:02:45 UTC) and the item reached "Ready for your review". E2E_TEST_CASES now says "one click".                                                                                                       |
| Video plays and downloads                        | Review page `<video>`: muted play for 3 s; Video tab: "Download MP4"                                                                            | **PASS.** readyState 4, 1080×1920, 19.5 s, playhead advanced to 2.9 s. Download `cinematic-educational-video-about-parrots-r1.mp4`: H.264/AAC, 1080×1920, 19.5 s (FFprobe).                                                                                                                                                                                                    |
| BUG-02 fix: one render at a time                 | Paused the render worker (SIGSTOP), pressed Render, cancelled, pressed Render again                                                             | **FAIL, then fixed (BUG-11).** The second render got 409 until the worker reached the cancelled job.                                                                                                                                                                                                                                                                           |
| E2E-04: renders survive a killed worker          | Killed the video worker and FFmpeg (`kill -9`) **twice** in one render (1080p, 8 scenes)                                                        | **FAIL, then fixed (BUG-11).** After the second kill BullMQ set the job aside (job FAILED), but the video stayed RENDERING and the item PRODUCING. With the BUG-02 lock the item could never be rendered again. Now: video FAILED with the "set aside… retry from Operations" message, item back to draft, new render 202. One kill still resumes automatically, as in E2E-04. |
| BUG-03 fix: cancel of a queued render            | Same paused-worker run, then resumed the worker                                                                                                 | **PASS.** Job CANCELLED, video FAILED "Cancelled", the next render READY.                                                                                                                                                                                                                                                                                                      |
| SEC: signed file links                           | Read a real link, pushed its expiry by a day, used a GET link for PUT, sent a Range request                                                     | **PASS.** Valid 600 s (the audit said "about an hour"; corrected to 10 minutes), altered expiry 403, wrong method 403, Range 206.                                                                                                                                                                                                                                              |
| SEC: refresh-token replay                        | Fresh session: rotate, wait 11 s (past the 10 s grace), replay the old token from another client                                                | **PASS.** Replay 401 and the real owner's session is revoked too (401).                                                                                                                                                                                                                                                                                                        |
| ISO: other users can't see data                  | Real UI signed in as user B, opened user A's item (overview, review, video) and project (page, chat)                                            | **PASS.** Nothing of A shown, no video element. Minor: the item pages say "Something went wrong… Try again" instead of "not found" (OPEN-14).                                                                                                                                                                                                                                  |
| Media checks                                     | Independent FFprobe of a newly rendered file                                                                                                    | **PASS.** 480×854, 7.17 s, audio the same length, peak −5.7 dB, no silences.                                                                                                                                                                                                                                                                                                   |
| Scene list on the review page                    | Looked at the rendered page                                                                                                                     | **Unclear label, fixed (BUG-12).** "Scene 1 0.0 s", "Scene 2 5.5 s" are start times but read as lengths; now "starts at 5.5 s".                                                                                                                                                                                                                                                |

## New findings

| ID      | Severity | Status | Finding                                                                                                                                                                                                                                               |
| ------- | -------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BUG-11  | High     | Fixed  | A cancelled render still in the queue, or a render set aside after its worker died twice, blocked new renders; the dead one also stayed "rendering" forever.                                                                                          |
| BUG-12  | Low      | Fixed  | Scene start times on the review page had no label.                                                                                                                                                                                                    |
| OPEN-12 | Medium   | Open   | "Create content item" in chat can be pressed again after a reload and makes another item; in auto mode each one runs the full pipeline (more AI cost). The server does not record which reply made which item, so a real fix needs a small migration. |
| OPEN-13 | Medium   | Open   | A render is set aside after only two worker deaths (BullMQ stall limit 1). On a 512 MB host an out-of-memory 1080p render would fail this way; it now fails cleanly and can be retried from Operations.                                               |
| OPEN-14 | Low      | Open   | Other users' or deleted items show a generic error instead of "not found".                                                                                                                                                                            |

Not a bug: in chat, Enter adds a new line and Ctrl/⌘ + Enter (or the Send button) sends. The hint
under the box says so.

## Evidence

- `review.mjs` output: R-01a/b/c, R-02, R-03, R-04 all PASS after the fix; R-01a FAIL before it.
- Killed-twice run: job FAILED "set aside", video FAILED with the same message, item DRAFT, new
  render 202.
- Suites after the fixes: API 165, video worker 26, web 27 tests pass; lint and typecheck clean.
  `videos.e2e-spec.ts` › "lets a new render start once the waiting one is cancelled or its job
  died" fails on the old code (409) and passes on the new code.
- UI screenshots in `evidence/screenshots/` (`review-*.png`).

## What this review could not check

- The live site (signed-in session expired; I don't type passwords into production).
- Real AI models, natural voices, image providers and social platforms (no keys here).
- Firefox and Safari (not installed in this sandbox).
