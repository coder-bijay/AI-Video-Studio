# Phase 5 — Research and source management

| Field           | Value                                                                       |
| --------------- | --------------------------------------------------------------------------- |
| Branch          | `feature/phase-05-research-sources`                                         |
| Priority        | P0                                                                          |
| Epic            | US-EPIC-05 Research & Verification                                          |
| Depends on      | [Phase 4](phase-04-ai-chat-content-understanding.md)                        |
| PRD reference   | [PRD](../requirements/PRD.md) §5.3, §12 ResearchReport/Source, §13 Research |
| Main code areas | apps/content-worker, packages/research-core                                 |
| Status          | Done                                                                        |

**Goal:** Gather evidence and create traceable research snapshots for factual claims.

## Frontend

- [x] `P05-FE-01` Build Research Studio report and progress view.
- [x] `P05-FE-02` Display sources, publisher, dates, URLs and evidence summaries.
- [x] `P05-FE-03` Allow source exclusion/flagging with an audit trail.

## Backend/research worker

- [x] `P05-BE-01` Implement ResearchReport and Source models.
- [x] `P05-BE-02` Implement search/research adapter and source retrieval pipeline.
- [x] `P05-BE-03` Generate research plan using topic, category, risk and freshness needs.
- [x] `P05-BE-04` Capture source metadata, retrieval date, URL fingerprint and evidence summaries.
- [x] `P05-BE-05` Deduplicate sources and record stale/inaccessible sources.
- [x] `P05-BE-06` Persist immutable research snapshots.

## QA/policy

- [x] `P05-QA-01` Test provenance, source conflicts and inaccessible URLs.
- [x] `P05-QA-02` Define category-specific source preferences and risk-based diversity/freshness thresholds.

## Acceptance criteria

- [x] AC-05.1: Factual prompts create research reports.
- [x] AC-05.2: Every source has provenance metadata.
- [x] AC-05.3: Sources are linked to claims/report.
- [x] AC-05.4: No citations or sources are fabricated.

## Implementation notes

- `packages/research-core`: SSRF-safe fetch, metadata/text extraction, research plan (category preferences, risk-based
  source counts, independence and freshness), search adapters (Wikipedia, static), pipeline with dedupe and status
  classification (OK, STALE, INACCESSIBLE, BLOCKED, NO_EVIDENCE), and the deterministic snapshot builder.
- Prisma: `ResearchReport`, `Source`, `SourceAuditEvent`, `ResearchSnapshot`.
- API: `/content-items/:id/research` (202), `/content-items/:id/research-reports`, `/research-reports/:id`,
  `/research-reports/:id/snapshots`, `/research-snapshots/:id`, `/sources/:id/actions`, `/sources/:id/audit`.
- Worker: `content.research` stores sources and snapshot v1; idempotent and owner-scoped.
- Web: Research Studio on the content item page (plan, live progress, coverage gaps, sources with provenance and
  verbatim evidence, exclude/flag with reasons and history, snapshots).
- AC-05.3: sources are linked to the report now; claim-level links arrive with claims in Phase 6.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
