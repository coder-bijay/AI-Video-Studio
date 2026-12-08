# Phase 12 — Publishing and scheduling

| Field           | Value                                                                               |
| --------------- | ----------------------------------------------------------------------------------- |
| Branch          | `feature/phase-12-publishing`                                                       |
| Priority        | P1                                                                                  |
| Epic            | US-EPIC-11 Publishing                                                               |
| Depends on      | [Phase 10](phase-10-review-approval.md), [Phase 11](phase-11-social-connections.md) |
| PRD reference   | [PRD](../requirements/PRD.md) §8, §12 PublishJob/PublishLog, §13 Publishing         |
| Main code areas | apps/publishing-worker, packages/publishing-core                                    |
| Status          | Done                                                                                |

**Goal:** Publish only approved revisions and track each destination independently.

## Frontend

- [x] `P12-FE-01` Build platform selector and metadata review.
- [x] `P12-FE-02` Support per-platform title/caption/description/hashtags/thumbnail/privacy.
- [x] `P12-FE-03` Build publish-now and scheduling flows with final confirmation.
- [x] `P12-FE-04` Build history, status, retry and cancel controls.

## Backend/publishing worker

- [x] `P12-BE-01` Implement PublishJob and PublishLog.
- [x] `P12-BE-02` Validate platform capabilities and metadata.
- [x] `P12-BE-03` Require exact-revision approval before accepting publish.
- [x] `P12-BE-04` Use idempotency keys; persist remote IDs and URLs.
- [x] `P12-BE-05` Implement upload, processing polling, scheduling, retries and reconciliation.
- [x] `P12-BE-06` Handle partial success across destinations.

## QA

- [x] `P12-QA-01` Test unapproved/stale revision rejection.
- [x] `P12-QA-02` Test duplicate request and retry protection.
- [x] `P12-QA-03` Test partial success and failure recovery.
- [x] `P12-QA-04` Test time zones and platform restrictions.

## Acceptance criteria

- [x] AC-12.1: Explicit user confirmation required.
- [x] AC-12.2: Only approved exact revision can publish.
- [x] AC-12.3: Each platform has independent status/history.
- [x] AC-12.4: Retries reconcile rather than blindly duplicate.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).

## How it was built

- **API** (`apps/api/src/publishing`): `GET /videos/:id/publish-defaults`, `POST /videos/:id/publish/preview`,
  `POST /videos/:id/publish` and `POST /videos/:id/schedule` (both 202), `GET /publish-jobs`,
  `GET /publish-jobs/:id`, `POST /publish-jobs/:id/retry`, `POST /publish-jobs/:id/cancel`.
- **Confirmation (AC-12.1):** the body must carry `confirm: true`, the revision and the checksum. The web
  panel shows a summary and enables the button only after the reviewer ticks the box.
- **Exact revision (AC-12.2):** `ApprovalsService.assertPublishable` runs on every request and every retry.
  The worker checks again before sending: approval still active, no newer revision, file hash unchanged.
  Rejecting a revision or starting a new render cancels its scheduled and queued posts.
- **Per destination (AC-12.3):** one `PublishJob` per account, each with its own status, attempts, logs
  and remote id or URL. A partial unique index allows one active post per revision per account.
- **No duplicates (AC-12.4):** an idempotency key plus a payload hash (same key and body replays; a
  different body gets 409). The upload handle is saved as soon as the platform returns it. A retry asks
  for the status of that handle, or first looks for an earlier post by its hidden marker (YouTube tag)
  or exact caption (Instagram) before uploading again.
- **Scheduling:** local wall time plus an IANA time zone. A time skipped by a daylight-saving jump is
  refused; a repeated time takes the first occurrence. The time must be 2 minutes to 180 days ahead.
  Jobs wait as delayed queue jobs; one that wakes early goes back to sleep.
- **Processing:** polled as delayed follow-up jobs (`PUBLISH_POLL_MS`, at most `PUBLISH_MAX_POLLS`); a
  timeout keeps the handle so a retry only checks status.
- **Tests:** `apps/api/test/publishing.e2e-spec.ts` (6) and `apps/publishing-worker/src/handlers/publish.test.ts`
  (16): stale approval, tampered file, lost response reconciled, revoked token, TikTok privacy re-checked
  at send time, poll timeout, last-attempt failure, temp file clean-up. Browser walkthrough: connect,
  approve, publish to YouTube and TikTok, schedule Instagram in New York time, cancel, filters, mobile.
