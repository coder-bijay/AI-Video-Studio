# Phase 10 — Review, editing and exact-revision approval

| Field           | Value                                                         |
| --------------- | ------------------------------------------------------------- |
| Branch          | `feature/phase-10-review-approval`                            |
| Priority        | P0                                                            |
| Epic            | US-EPIC-09 Review & Approval                                  |
| Depends on      | [Phase 9](phase-09-video-rendering.md)                        |
| PRD reference   | [PRD](../requirements/PRD.md) §8, §12 Approval, §13 Approvals |
| Main code areas | apps/web, apps/api                                            |
| Status          | Not started                                                   |

**Goal:** Bind approval to the exact immutable rendered output.

## Frontend

- [ ] `P10-FE-01` Build video preview/review page.
- [ ] `P10-FE-02` Allow scene-level edits and regeneration.
- [ ] `P10-FE-03` Show revision history and comparisons.
- [ ] `P10-FE-04` Add approve/reject with comments.

## Backend

- [ ] `P10-BE-01` Implement Approval with video revision and checksum.
- [ ] `P10-BE-02` Validate approval against current immutable render.
- [ ] `P10-BE-03` Invalidate previous approval after new render.
- [ ] `P10-BE-04` Block publishing without valid approval for requested revision.

## QA

- [ ] `P10-QA-01` Approve revision N then render N+1; prove N+1 is not approved.
- [ ] `P10-QA-02` Test rejected/regenerated lifecycle.
- [ ] `P10-QA-03` Test publishing API rejects unapproved revisions.

## Acceptance criteria

- [ ] AC-10.1: User can preview and revise.
- [ ] AC-10.2: Approval references exact revision and checksum.
- [ ] AC-10.3: New render requires new approval.
- [ ] AC-10.4: Publishing rejects stale approvals.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
