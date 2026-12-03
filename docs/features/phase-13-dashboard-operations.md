# Phase 13 — Dashboard, notifications, monitoring and costs

| Field           | Value                                           |
| --------------- | ----------------------------------------------- |
| Branch          | `feature/phase-13-dashboard-operations`         |
| Priority        | P1                                              |
| Epic            | US-EPIC-12 Operations & Production              |
| Depends on      | [Phase 1](phase-01-auth-workspace.md)           |
| PRD reference   | [PRD](../requirements/PRD.md) §9 Dashboard, §16 |
| Main code areas | apps/web, apps/api, packages/logger             |
| Status          | Not started                                     |

**Goal:** Provide operational visibility for generation and publishing.

## Frontend

- [ ] `P13-FE-01` Show recent projects, content, pending verification/approval and publishing.
- [ ] `P13-FE-02` Add job-failure, review and publish notifications.
- [ ] `P13-FE-03` Show provider usage and estimated cost where available.

## Backend/operations

- [ ] `P13-BE-01` Add structured logs and correlation IDs.
- [ ] `P13-BE-02` Expose queue depth, job duration, provider failures and render metrics.
- [ ] `P13-BE-03` Add usage/cost events and aggregation APIs.
- [ ] `P13-BE-04` Add cancellation, dead-letter inspection and controlled retry.

## Acceptance criteria

- [ ] AC-13.1: Dashboard reflects real job states.
- [ ] AC-13.2: Failures have actionable messages.
- [ ] AC-13.3: Usage is attributable to project and job.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
