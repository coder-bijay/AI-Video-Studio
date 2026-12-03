# Phase 6 — Claim verification and mandatory gate

| Field           | Value                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------- |
| Branch          | `feature/phase-06-claim-verification-gate`                                               |
| Priority        | P0                                                                                       |
| Epic            | US-EPIC-05 Research & Verification                                                       |
| Depends on      | [Phase 5](phase-05-research-sources.md)                                                  |
| PRD reference   | [PRD](../requirements/PRD.md) §5.2, §5.4, §12 FactClaim/ClaimEvidence/VerificationReview |
| Main code areas | apps/verification-worker, packages/verification-core, apps/api                           |
| Status          | Not started                                                                              |

**Goal:** Make claim-level verification a server-enforced dependency for factual scripts.

## Frontend

- [ ] `P06-FE-01` Build Verification Studio with claim list, evidence and source links.
- [ ] `P06-FE-02` Show VERIFIED, PARTIALLY_VERIFIED, UNVERIFIED, CONTRADICTED, OUTDATED and NEEDS_HUMAN_REVIEW states.
- [ ] `P06-FE-03` Allow authorized human review with rationale.
- [ ] `P06-FE-04` Show blocked status and exact issues preventing generation.

## Backend/verification worker

- [ ] `P06-BE-01` Implement FactClaim, ClaimEvidence and VerificationReview models.
- [ ] `P06-BE-02` Extract atomic claims from research material.
- [ ] `P06-BE-03` Evaluate support, contradiction, source quality, freshness and ambiguity.
- [ ] `P06-BE-04` Apply category/risk policy rules.
- [ ] `P06-BE-05` Finalize immutable verification snapshots.
- [ ] `P06-BE-06` Enforce gate in every factual script-generation service/API.
- [ ] `P06-BE-07` Re-verify edited claims and reject stale snapshots.

## Safety/QA

- [ ] `P06-QA-01` Prove direct API calls cannot bypass the gate.
- [ ] `P06-QA-02` Test fictional content bypasses sourcing only for invented events but still passes safety checks.
- [ ] `P06-QA-03` Test mixed content verifies factual portions.
- [ ] `P06-QA-04` Test high-risk claims require human review.
- [ ] `P06-QA-05` Test audit history and policy version tracking.

## Acceptance criteria

- [ ] AC-06.1: Every factual claim has status and evidence.
- [ ] AC-06.2: Factual script generation blocks until mandatory claims pass.
- [ ] AC-06.3: Human decisions are auditable.
- [ ] AC-06.4: Fictional content follows separate policy path.
- [ ] AC-06.5: Frontend manipulation cannot bypass server-side gate.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
