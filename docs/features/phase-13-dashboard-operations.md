# Phase 13 — Dashboard, notifications, monitoring and costs

| Field           | Value                                           |
| --------------- | ----------------------------------------------- |
| Branch          | `feature/phase-13-dashboard-operations`         |
| Priority        | P1                                              |
| Epic            | US-EPIC-12 Operations & Production              |
| Depends on      | [Phase 1](phase-01-auth-workspace.md)           |
| PRD reference   | [PRD](../requirements/PRD.md) §9 Dashboard, §16 |
| Main code areas | apps/web, apps/api, packages/logger             |
| Status          | Done                                            |

**Goal:** Provide operational visibility for generation and publishing.

## Frontend

- [x] `P13-FE-01` Show recent projects, content, pending verification/approval and publishing.
- [x] `P13-FE-02` Add job-failure, review and publish notifications.
- [x] `P13-FE-03` Show provider usage and estimated cost where available.

## Backend/operations

- [x] `P13-BE-01` Add structured logs and correlation IDs.
- [x] `P13-BE-02` Expose queue depth, job duration, provider failures and render metrics.
- [x] `P13-BE-03` Add usage/cost events and aggregation APIs.
- [x] `P13-BE-04` Add cancellation, dead-letter inspection and controlled retry.

## Acceptance criteria

- [x] AC-13.1: Dashboard reflects real job states.
- [x] AC-13.2: Failures have actionable messages.
- [x] AC-13.3: Usage is attributable to project and job.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).

## How it was built

- **Dashboard (`GET /dashboard`, P13-FE-01, AC-13.1):** counts and lists come straight from the records the
  workers write: revisions awaiting a decision (newest ready revision with no decision), items in research
  or verification and the claims that need review, running jobs with progress and a link, recent content,
  scheduled and recent posts, failures in the last 7 days, and accounts that need reconnecting.
- **Notifications (`GET /notifications`, `POST /notifications/read`, P13-FE-02, AC-13.2):** derived on read
  from failed jobs, ready revisions, published and failed posts, and accounts needing attention. Each says
  what happened, why (the stored error) and links to the page that fixes it. Unread = newer than the user's
  `notificationsReadAt`. Shown as a bell with a count in the header.
- **Usage and cost (`GET /usage?days=`, P13-BE-03, AC-13.3):** workers record a `UsageEvent` for every new
  provider call (LLM tokens, voice characters, images, animation seconds), every render (seconds) and
  every upload, with the project, content item and job. Reused (cached) assets are not counted. Costs are
  estimates from a price table in `packages/database/src/usage.ts`; mock and local providers cost 0.
  Recording never fails the job.
- **Metrics (`GET /ops/metrics?days=`, P13-BE-02):** queue depth per queue and dead-letter queue (null when
  Redis is unreachable), job counts with average and 95th-percentile duration per job type, failures by
  provider, render counts and times, and posts per platform and status.
- **Dead letters (P13-BE-04):** `GET /ops/dead-letters` lists the owner's dead letters across queues;
  `POST /ops/dead-letters/:queue/:id/retry` re-queues one only if its job is still failed, with a fresh
  queue id; `DELETE` removes one. Publishing dead letters must be retried from the Publishing page (which
  re-checks the approval). Any job that reaches a dead-letter queue now has its record marked failed, so
  nothing stays "queued" forever (found while testing: an invalid payload left a job queued).
- **Correlation IDs (P13-BE-01):** request IDs from the API travel in every queue envelope and appear on
  every worker log line and on dead letters ("Reference").
- **Tests:** `apps/api/test/operations.e2e-spec.ts` (5), usage assertions in the content, video and
  publishing worker suites, `packages/database/src/dead-letter.test.ts`. Browser walkthrough: dashboard,
  bell and mark-as-read, Operations page, dead-letter retry, mobile.
