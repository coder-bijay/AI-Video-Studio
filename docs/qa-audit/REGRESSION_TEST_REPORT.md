# 06 · Regression test report

Every fix was first reproduced, then covered by a test that **fails on the old code and passes on the
new code** (checked by stashing the fix and re-running), then the affected workflows were run again
end to end on the rebuilt services.

## Fix-level regression tests

| Bug       | Test                                                                                             | Old code      | New code                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------ | ------------- | ------------------------------------------------------------------------------------------------ |
| BUG-01    | `apps/api/test/scripts.e2e-spec.ts` › starts one script when Generate is pressed twice at once   | ✗ fails       | ✓ passes (10/10 runs)                                                                            |
| BUG-02    | `apps/api/test/videos.e2e-spec.ts` › queues one render when Render is pressed twice at once      | ✗ fails       | ✓ passes (10/10 runs)                                                                            |
| BUG-03    | `apps/video-worker/src/handlers/render.test.ts` › closes a render cancelled before it starts     | ✗ fails       | ✓ passes                                                                                         |
| BUG-03    | `…render.test.ts` › keeps nothing from a render cancelled while it runs                          | ✗ fails       | ✓ passes                                                                                         |
| BUG-11    | `videos.e2e-spec.ts` › lets a new render start once the waiting one is cancelled or its job died | ✗ fails (409) | ✓ passes                                                                                         |
| BUG-11    | `render.test.ts` › closes the video of a render whose job died                                   | (new)         | ✓ passes                                                                                         |
| BUG-04    | Found by the BUG-01 test (1 run in 2 gave a 500)                                                 | ✗ flaky 500   | ✓ 0 failures in 10 runs                                                                          |
| BUG-05    | `apps/api/src/config/app-config.spec.ts` › starts from a copy of .env.example                    | ✗ fails       | ✓ passes                                                                                         |
| BUG-06    | `packages/config/src/index.test.ts` › reads blank S3 lines as "not set"                          | (new)         | ✓ passes                                                                                         |
| BUG-07/08 | `ui-pass.cjs` overflow check on 22 pages × 4 sizes                                               | ✗ 11 pages    | ✓ 0 pages                                                                                        |
| BUG-09    | `curl -I /login` on the rebuilt web app                                                          | HSTS only     | ✓ DENY, `frame-ancestors 'none'`, nosniff, referrer, permissions; API keeps helmet's own headers |
| BUG-10    | Playwright: edit a scene, dispatch `beforeunload`                                                | not cancelled | ✓ cancelled while dirty                                                                          |

## Workflow regression (rebuilt services)

| Changed area                          | Re-run                                                                                                                        | Result                                                                     |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Script generation (BUG-01)            | Script generation, scene generation, visual prompts, voice, timeline, render: smoke, 8 scenarios × 2, AUTO-01..07, MAN-01..06 | All pass                                                                   |
| Rendering (BUG-02/03)                 | Every render path (template, extra formats, plain settings, footage, recovery after a killed worker); AUTO-E14/E15            | All pass; AUTO-E14 now 409/202, AUTO-E15 now "job CANCELLED; video FAILED" |
| Media jobs (BUG-03)                   | Media for every scenario, footage, manual edits                                                                               | All pass                                                                   |
| Settings / dashboard (BUG-04/08)      | Dashboard, settings and project creation in the UI pass and PERF-02 (50 concurrent dashboards: 0 errors)                      | All pass                                                                   |
| Config (BUG-05/06)                    | API and all four workers started from `.env` copied from `.env.example` with blanks                                           | All start; health ready                                                    |
| Web layout and headers (BUG-07/09/10) | UI pass 22 pages × 4 sizes + signed-out redirects; XSS project page (no dialog)                                               | 91/91 clean                                                                |

## Full suites after the fixes

| Suite                                                   | Before the audit                                  | After the fixes                                                                                        |
| ------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Unit + integration (19 packages, `pnpm turbo run test`) | 669 pass                                          | 673 pass (+4 new); 675 after the independent review's fixes                                            |
| Lint, typecheck, Prettier                               | clean                                             | clean                                                                                                  |
| Smoke E2E                                               | pass (102 s)                                      | pass incl. mock publishing (110 s)                                                                     |
| Scenarios (8 types × auto/manual)                       | 207/214                                           | 257/257 (stale check fixed; see OPEN-10 for the research race that can still make R6 wait at the gate) |
| Edge cases                                              | 37/41 (4 publishing checks need mock social mode) | 41/41 with `SOCIAL_PROVIDER_MODE=mock`                                                                 |
| Audit harness (76 checks)                               | 4 real failures (E13, E14, E15 + harness issues)  | 69 PASS, 1 PARTIAL, 6 NOT IMPLEMENTED, 0 FAIL                                                          |
| UI pass                                                 | 11 overflow failures                              | 0                                                                                                      |

After the independent review's fixes (BUG-11, BUG-12) the API, video-worker and web suites were run again: 165 + 26 + 27 tests pass, lint and typecheck clean, and every runtime check in `review.mjs` passes.

No regression was found. CI on the pull request runs the same lint, typecheck, test and build gates.
