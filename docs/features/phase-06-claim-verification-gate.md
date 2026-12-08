# Phase 6 — Claim verification and mandatory gate

| Field           | Value                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------- |
| Branch          | `feature/phase-06-claim-verification-gate`                                               |
| Priority        | P0                                                                                       |
| Epic            | US-EPIC-05 Research & Verification                                                       |
| Depends on      | [Phase 5](phase-05-research-sources.md)                                                  |
| PRD reference   | [PRD](../requirements/PRD.md) §5.2, §5.4, §12 FactClaim/ClaimEvidence/VerificationReview |
| Main code areas | apps/verification-worker, packages/verification-core, apps/api                           |
| Status          | Done                                                                                     |

**Goal:** Make claim-level verification a server-enforced dependency for factual scripts.

## Frontend

- [x] `P06-FE-01` Build Verification Studio with claim list, evidence and source links.
- [x] `P06-FE-02` Show VERIFIED, PARTIALLY_VERIFIED, UNVERIFIED, CONTRADICTED, OUTDATED and NEEDS_HUMAN_REVIEW states.
- [x] `P06-FE-03` Allow authorized human review with rationale.
- [x] `P06-FE-04` Show blocked status and exact issues preventing generation.

## Backend/verification worker

- [x] `P06-BE-01` Implement FactClaim, ClaimEvidence and VerificationReview models.
- [x] `P06-BE-02` Extract atomic claims from research material.
- [x] `P06-BE-03` Evaluate support, contradiction, source quality, freshness and ambiguity.
- [x] `P06-BE-04` Apply category/risk policy rules.
- [x] `P06-BE-05` Finalize immutable verification snapshots.
- [x] `P06-BE-06` Enforce gate in every factual script-generation service/API.
- [x] `P06-BE-07` Re-verify edited claims and reject stale snapshots.

## Safety/QA

- [x] `P06-QA-01` Prove direct API calls cannot bypass the gate.
- [x] `P06-QA-02` Test fictional content bypasses sourcing only for invented events but still passes safety checks.
- [x] `P06-QA-03` Test mixed content verifies factual portions.
- [x] `P06-QA-04` Test high-risk claims require human review.
- [x] `P06-QA-05` Test audit history and policy version tracking.

## Acceptance criteria

- [x] AC-06.1: Every factual claim has status and evidence.
- [x] AC-06.2: Factual script generation blocks until mandatory claims pass.
- [x] AC-06.3: Human decisions are auditable.
- [x] AC-06.4: Fictional content follows separate policy path.
- [x] AC-06.5: Frontend manipulation cannot bypass server-side gate.

## Implementation notes

- `packages/verification-core/src/claims`: claim extraction (sentences quoted in the research snapshot, de-duplicated
  and ranked), lexical evidence matching (supports / contradicts on number or negation mismatch / context), the
  status policy (PRD §5.2 with risk-based source counts and `humanReviewRiskLevels`) and `evaluateGate`.
  No model confidence is used as evidence.
- Prisma: `FactClaim`, `ClaimEvidence`, `VerificationReview` (append-only, with policy version and sources
  considered), `VerificationSnapshot` (immutable, versioned, with a claims hash).
- verification-worker: `verification.run` extracts and evaluates claims against a research snapshot. Human decisions
  survive only while the claim and the evidence snapshot are unchanged.
- API: `/research-reports/:id/verify` (202), `/research-reports/:id/claims` (GET, POST), `PATCH /claims/:id`
  (re-verifies on meaning change), `/claims/:id/review`, `/claims/:id/reviews`, `/research-reports/:id/finalize`,
  `/verification-snapshots/:id`, `/content-items/:id/verification-gate`.
- `VerificationGateService.assertAllowed` is the single server-side gate: 422 `VERIFICATION_GATE_BLOCKED` with the
  exact issues. A snapshot is stale when any claim's text, type, status or removal changed, or the research snapshot
  changed. Phase 7 script generation calls it.
- Strict request schemas: clients cannot set a claim's status; factual content cannot relabel claims as creative.
- Web: Verification Studio with the gate banner, claim states, quoted evidence with source links, reasoned human
  decisions, edits with re-checks and full history.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
