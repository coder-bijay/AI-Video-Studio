# Phase 5 — Research and source management

| Field           | Value                                                                       |
| --------------- | --------------------------------------------------------------------------- |
| Branch          | `feature/phase-05-research-sources`                                         |
| Priority        | P0                                                                          |
| Epic            | US-EPIC-05 Research & Verification                                          |
| Depends on      | [Phase 4](phase-04-ai-chat-content-understanding.md)                        |
| PRD reference   | [PRD](../requirements/PRD.md) §5.3, §12 ResearchReport/Source, §13 Research |
| Main code areas | apps/content-worker, packages/research-core                                 |
| Status          | Not started                                                                 |

**Goal:** Gather evidence and create traceable research snapshots for factual claims.

## Frontend

- [ ] `P05-FE-01` Build Research Studio report and progress view.
- [ ] `P05-FE-02` Display sources, publisher, dates, URLs and evidence summaries.
- [ ] `P05-FE-03` Allow source exclusion/flagging with an audit trail.

## Backend/research worker

- [ ] `P05-BE-01` Implement ResearchReport and Source models.
- [ ] `P05-BE-02` Implement search/research adapter and source retrieval pipeline.
- [ ] `P05-BE-03` Generate research plan using topic, category, risk and freshness needs.
- [ ] `P05-BE-04` Capture source metadata, retrieval date, URL fingerprint and evidence summaries.
- [ ] `P05-BE-05` Deduplicate sources and record stale/inaccessible sources.
- [ ] `P05-BE-06` Persist immutable research snapshots.

## QA/policy

- [ ] `P05-QA-01` Test provenance, source conflicts and inaccessible URLs.
- [ ] `P05-QA-02` Define category-specific source preferences and risk-based diversity/freshness thresholds.

## Acceptance criteria

- [ ] AC-05.1: Factual prompts create research reports.
- [ ] AC-05.2: Every source has provenance metadata.
- [ ] AC-05.3: Sources are linked to claims/report.
- [ ] AC-05.4: No citations or sources are fabricated.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
