# Phase 10 — Review, editing and exact-revision approval

| Field           | Value                                                         |
| --------------- | ------------------------------------------------------------- |
| Branch          | `feature/phase-10-review-approval`                            |
| Priority        | P0                                                            |
| Epic            | US-EPIC-09 Review & Approval                                  |
| Depends on      | [Phase 9](phase-09-video-rendering.md)                        |
| PRD reference   | [PRD](../requirements/PRD.md) §8, §12 Approval, §13 Approvals |
| Main code areas | apps/web, apps/api                                            |
| Status          | Done                                                          |

**Goal:** Bind approval to the exact immutable rendered output.

## Frontend

- [x] `P10-FE-01` Build video preview/review page.
- [x] `P10-FE-02` Allow scene-level edits and regeneration. _Each scene links to Script Studio (edits save a new version) and Media Studio (swap or regenerate), then Video Studio renders a new revision._
- [x] `P10-FE-03` Show revision history and comparisons.
- [x] `P10-FE-04` Add approve/reject with comments.

## Backend

- [x] `P10-BE-01` Implement Approval with video revision and checksum.
- [x] `P10-BE-02` Validate approval against current immutable render.
- [x] `P10-BE-03` Invalidate previous approval after new render.
- [x] `P10-BE-04` Block publishing without valid approval for requested revision.

## QA

- [x] `P10-QA-01` Approve revision N then render N+1; prove N+1 is not approved.
- [x] `P10-QA-02` Test rejected/regenerated lifecycle.
- [x] `P10-QA-03` Test publishing API rejects unapproved revisions. _Tested against the publishing guard (`ApprovalsService.assertPublishable`) and `GET …/publishability`; Phase 12 publish endpoints must call the guard and add their own API test._

## Acceptance criteria

- [x] AC-10.1: User can preview and revise.
- [x] AC-10.2: Approval references exact revision and checksum.
- [x] AC-10.3: New render requires new approval.
- [x] AC-10.4: Publishing rejects stale approvals.

## Implementation notes

- `Approval` rows: video, revision, SHA-256 checksum, decision (APPROVED or REJECTED), comment, reviewer and
  time. They are never edited, except that an approval is revoked with a reason. A partial unique index allows
  only one standing approval per video.
- The review state (`PENDING`, `APPROVED`, `REJECTED`, `SUPERSEDED`, `NOT_READY`) is worked out on every read. An
  approval counts only while it is not revoked, names the video's revision and checksum, and no newer revision
  exists. A failed render does not count as newer.
- Requesting a render revokes standing approvals for the item at once (`supersededByRevision`), so approval
  never carries over, even while the new render is running.
- Approve and reject need the revision in the path and the checksum of the file the reviewer watched. The
  video must be ready and have passed its checks. Approving also re-runs the verification gate and re-hashes
  the stored MP4 (`OUTPUT_TAMPERED` if it changed). A rejection needs a comment and withdraws a standing
  approval of that revision.
- The publishing guard `assertPublishable(owner, video, revision, checksum)` fails with `NOT_APPROVED`,
  `APPROVAL_STALE`, `REVISION_MISMATCH`, `CHECKSUM_MISMATCH` or `OUTPUT_TAMPERED`. It also re-runs the gate
  and the file hash.
- Item status: In review after a successful render, Approved after approval, Draft after a rejection, and
  Producing while a new render runs.
- API: `POST /videos/:id/revisions/:revision/approve|reject`, `GET /videos/:id/approval`,
  `GET /videos/:id/revisions/:revision/publishability` and `GET /content-items/:id/approvals`. Video views
  include `review`.
- Web: `/content/:id/review` has a revision picker, the player, the decision panel with checksum and
  publishing status, a side-by-side comparison with a list of changes, scene cards with edit links, and the
  review history.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
