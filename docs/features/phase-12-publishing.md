# Phase 12 — Publishing and scheduling

| Field           | Value                                                                               |
| --------------- | ----------------------------------------------------------------------------------- |
| Branch          | `feature/phase-12-publishing`                                                       |
| Priority        | P1                                                                                  |
| Epic            | US-EPIC-11 Publishing                                                               |
| Depends on      | [Phase 10](phase-10-review-approval.md), [Phase 11](phase-11-social-connections.md) |
| PRD reference   | [PRD](../requirements/PRD.md) §8, §12 PublishJob/PublishLog, §13 Publishing         |
| Main code areas | apps/publishing-worker, packages/publishing-core                                    |
| Status          | Not started                                                                         |

**Goal:** Publish only approved revisions and track each destination independently.

## Frontend

- [ ] `P12-FE-01` Build platform selector and metadata review.
- [ ] `P12-FE-02` Support per-platform title/caption/description/hashtags/thumbnail/privacy.
- [ ] `P12-FE-03` Build publish-now and scheduling flows with final confirmation.
- [ ] `P12-FE-04` Build history, status, retry and cancel controls.

## Backend/publishing worker

- [ ] `P12-BE-01` Implement PublishJob and PublishLog.
- [ ] `P12-BE-02` Validate platform capabilities and metadata.
- [ ] `P12-BE-03` Require exact-revision approval before accepting publish.
- [ ] `P12-BE-04` Use idempotency keys; persist remote IDs and URLs.
- [ ] `P12-BE-05` Implement upload, processing polling, scheduling, retries and reconciliation.
- [ ] `P12-BE-06` Handle partial success across destinations.

## QA

- [ ] `P12-QA-01` Test unapproved/stale revision rejection.
- [ ] `P12-QA-02` Test duplicate request and retry protection.
- [ ] `P12-QA-03` Test partial success and failure recovery.
- [ ] `P12-QA-04` Test time zones and platform restrictions.

## Acceptance criteria

- [ ] AC-12.1: Explicit user confirmation required.
- [ ] AC-12.2: Only approved exact revision can publish.
- [ ] AC-12.3: Each platform has independent status/history.
- [ ] AC-12.4: Retries reconcile rather than blindly duplicate.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
