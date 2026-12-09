# Phase 17: UI polish and full flow testing

**Status:** Done · **Branch:** `feature/phase-17-ui-polish` · **Depends on:** 15, 16

## What changed

- [x] **P17-BE-01** `GET content-items/:id/progress`: each step (research, verify, script, media, video,
      review, publish) with its state (done, running, needs you, to do, not needed). It uses the same
      verification gate the API enforces, so the two never disagree. Owner-scoped.
- [x] **P17-FE-01** Progress stepper on the item page: the next step is highlighted and named, each
      step links to where it is done, and it follows background work. Works at phone width.
- [x] **P17-BE-02** `POST content-items/:id/classify`: ideas added from the project form are now
      classified by the same understanding job as chat (before, they stayed unclassified, so fiction
      could never skip research). Nobody can set the type by hand, so fiction cannot be declared to
      skip fact-checking. The form classifies right after creating; the item page offers "Classify
      now" and links to the chat when more detail is needed.
- [x] **P17-FE-02** For fiction, research is folded into an "optional" section.
- [x] **P17-FE-03** Fixes: Video Studio was 84 px too wide on phones (long check details); the autopilot
      card squeezed its message on phones; "Edit brief" now looks like a button.
- [x] **P17-AI-01** Offline story writer follows the prompt's action ("a turtle who learns to swim" →
      "More than anything, they wanted to learn to swim."), not only the subject.

## How it was tested

- Page sweep: 20 pages at desktop (1366 px) and phone (390 px) width; no console errors, no failed
  requests, no horizontal overflow.
- Manual flow through the real UI with Playwright, as a person would click it: new project (the form
  refuses a missing category) → new idea → classified as fiction automatically → script → media →
  render (38 s) → review (11 technical checks) → approve → publish to YouTube (mock). Publish stays
  disabled until "I have reviewed this revision" is ticked. Zero errors on every page.
- API e2e tests for progress (every state, owner scope) and classify (job queued, reuse, 409 while
  busy, 404 for other owners, type cannot be patched by hand). Unit tests for the story action.
- Full gate: lint, typecheck, test and build, 77 of 77.

The factual path (research and verification) could not be clicked through live because this
environment blocks outside websites; its API tests cover it.
