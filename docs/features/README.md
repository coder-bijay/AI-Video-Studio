# Feature Backlog — Universal AI Video Studio

Each phase below is one feature branch and one task file. Task IDs use the form
`P<phase>-<area>-<nn>`. Areas: `REPO` tooling, `INFRA` infrastructure, `FE` frontend,
`BE` backend/API/data, `WK` worker, `QA` testing/policy. Tick a checkbox when the task is done.

Priority: **P0** = MVP blocker · **P1** = needed for a usable first release · **P2** = post-MVP.

| Phase | Feature                                                                                               | Priority | Branch                                           | Depends on     |
| ----- | ----------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------ | -------------- |
| 0     | [Monorepo and infrastructure foundation](phase-00-monorepo-foundation.md)                             | P0       | `feature/phase-00-monorepo-foundation`           | —              |
| 1     | [Authentication and workspace shell](phase-01-auth-workspace.md)                                      | P0       | `feature/phase-01-auth-workspace`                | 0              |
| 2     | [Generic projects and content items](phase-02-projects-content-items.md)                              | P0       | `feature/phase-02-projects-content-items`        | 1              |
| 3     | [Global settings, rules and audience profiles](phase-03-rules-audience-profiles.md)                   | P0       | `feature/phase-03-rules-audience-profiles`       | 2              |
| 4     | [AI chat and content understanding](phase-04-ai-chat-content-understanding.md)                        | P0       | `feature/phase-04-ai-chat-content-understanding` | 2, 3           |
| 5     | [Research and source management](phase-05-research-sources.md)                                        | P0       | `feature/phase-05-research-sources`              | 4              |
| 6     | [Claim verification and mandatory gate](phase-06-claim-verification-gate.md)                          | P0       | `feature/phase-06-claim-verification-gate`       | 5              |
| 7     | [Script Studio and versioning](phase-07-script-studio.md)                                             | P0       | `feature/phase-07-script-studio`                 | 3, 6           |
| 8     | [Voice, image and asset generation](phase-08-voice-image-assets.md)                                   | P0       | `feature/phase-08-voice-image-assets`            | 7              |
| 9     | [Video composition and rendering](phase-09-video-rendering.md)                                        | P0       | `feature/phase-09-video-rendering`               | 8              |
| 10    | [Review, editing and exact-revision approval](phase-10-review-approval.md)                            | P0       | `feature/phase-10-review-approval`               | 9              |
| 11    | [Social account integrations](phase-11-social-connections.md)                                         | P1       | `feature/phase-11-social-connections`            | 1              |
| 12    | [Publishing and scheduling](phase-12-publishing.md)                                                   | P1       | `feature/phase-12-publishing`                    | 10, 11         |
| 13    | [Dashboard, notifications, monitoring and costs](phase-13-dashboard-operations.md)                    | P1       | `feature/phase-13-dashboard-operations`          | 1              |
| 14    | [Production hardening and rollout](phase-14-production-hardening.md)                                  | P0       | `feature/phase-14-production-hardening`          | 0              |
| 15    | [Video types, original sound and autopilot](phase-15-video-modes.md)                                  | P0       | `feature/phase-15-video-modes`                   | 7, 9           |
| 16    | [Originality check](phase-16-originality.md)                                                          | P0       | `feature/phase-16-originality`                   | 7, 15          |
| 17    | [UI polish and full flow testing](phase-17-ui-polish.md)                                              | P1       | `feature/phase-17-ui-polish`                     | 15, 16         |
| 18    | [Live scenario tests and fixes](phase-18-scenario-tests.md)                                           | P1       | `feature/phase-18-scenario-fixes`                | 15, 16, 17     |
| 19    | [Social channels per project](phase-19-project-social-accounts.md)                                    | P1       | `feature/phase-19-project-social-accounts`       | 11, 15         |
| 23    | [Features from the earlier app](phase-23-old-app-ports.md)                                            | P1       | `feature/…` (one per item)                       | 4, 6, 8, 9, 15 |
| 24    | [Studio upgrade: platforms, reference editing, timeline, all video kinds](phase-24-studio-upgrade.md) | P1       | `feature/p24-…` (one per item)                   | 9, 15, 22, 23  |
| 25    | [Song mode for kids rhymes](phase-25-song-mode.md)                                                    | P1       | `claude/project-thread-ca30b9`                   | 15, 22         |

## Branching workflow

- `main`: stable, release-ready.
- `develop`: integration branch. Feature branches are cut from it and merged back by PR.
- `feature/phase-NN-<slug>`: one branch per phase (table above). Use sub-branches such as
  `feature/phase-06-claim-verification-gate/gate-api` for larger stories if needed.

Recommended build order: 0 → 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10 → 11 → 12 → 13 → 14.
Phases 11 and 13 can start in parallel once Phase 1 is done.

## Cross-cutting engineering tasks

| **Area**             | **Tasks**                                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------- |
| Data integrity       | Foreign keys, owner scope, immutable snapshots, audit events and migration discipline.                          |
| Queue reliability    | Versioned payloads, idempotency, bounded retries/backoff, dead letters, cancellation and graceful shutdown.     |
| Provider abstraction | Typed adapters, capability registry, timeouts, rate limits, fallback and cost tracking.                         |
| Security             | Secret encryption, secure cookies, CSRF, upload validation, SSRF protection, redacted logs and least privilege. |
| Observability        | Correlation IDs, structured logs, metrics, traces, job progress and provider cost/latency.                      |
| Testing              | Unit tests for policy, API/DB integration, worker contract tests and full E2E.                                  |
| Accessibility        | Keyboard navigation, accessible forms/dialogs, readable contrast, captions and responsive UI.                   |
| Localization         | English/Nepali content support, Unicode-safe fonts and subtitle rendering.                                      |
| Rights/compliance    | Source attribution, media licenses, platform policy and child-directed content safeguards.                      |

## Critical end-to-end test scenarios

- Factual cat video: prompt → research → claims → evidence → verified →
  script → voice/visuals → render → approve → publish.

- Unsupported claim: gate blocks; user revises/removes it;
  re-verification is required.

- Contradicted claim: conflicting evidence is shown and claim cannot be
  used as written.

- Fictional bedtime story: invented events skip factual sourcing but
  pass safety and audience checks.

- Mixed science story: factual science statements are verified;
  fictional characters remain creative.

- Children's educational video: age profile, factual checks,
  unsafe-content checks and configured extra review apply.

- Motorcycle review: generic project flow uses optional motorcycle
  specifications and official sources.

- Script edit changes factual meaning: affected verification invalidates
  and downstream generation blocks.

- Video revision N is approved, revision N+1 is rendered: N+1 needs new
  approval.

- Multi-platform publishing: one destination succeeds and another fails;
  statuses remain independent and retry reconciles.

- Security: user cannot access another owner's project, report, asset,
  video or job by guessing an ID.

## Suggested backlog epics

| **Epic**   | **Name**                 | **Included feature areas**                                            |
| ---------- | ------------------------ | --------------------------------------------------------------------- |
| US-EPIC-01 | Platform Foundation      | Monorepo, CI, Docker, shared packages, database and queues.           |
| US-EPIC-02 | Workspace & Projects     | Auth, dashboard, projects, content items and conversations.           |
| US-EPIC-03 | Configuration & Audience | Global settings, rules, overrides and audience profiles.              |
| US-EPIC-04 | AI Content Understanding | Chat, classification, context builder and structured prompt handling. |
| US-EPIC-05 | Research & Verification  | Sources, claims, evidence, human review and generation gate.          |
| US-EPIC-06 | Script Studio            | Structured scripts, bilingual variants, editing and versioning.       |
| US-EPIC-07 | Media Generation         | ElevenLabs, images, uploads, library and provenance.                  |
| US-EPIC-08 | Video Production         | AI animation, Remotion, FFmpeg, scenes, rendering and validation.     |
| US-EPIC-09 | Review & Approval        | Preview, revisions, approval history and exact-revision enforcement.  |
| US-EPIC-10 | Social Integrations      | OAuth, token lifecycle and capability checks.                         |
| US-EPIC-11 | Publishing               | Metadata, upload, schedule, polling, retries and history.             |
| US-EPIC-12 | Operations & Production  | Monitoring, cost, security, compliance, CI/CD and deployment.         |

## Dependency and sequencing notes

- Agree on ContentItem, ResearchReport, FactClaim and verification
  snapshot contracts before full video generation.

- Implement and test the server-side verification gate before relying on
  UI controls.

- Stabilize structured script schema and claim traceability before scene
  generation.

- Use mock providers so worker tests do not require paid API calls.

- Implement immutable video revisions and exact-revision approval before
  social publishing.

- Validate platform API eligibility and child-directed publishing
  requirements before production commitments.

- Keep workers independently deployable while sharing typed contracts in
  the monorepo.

## Definition of done (every feature)

- Acceptance criteria met and reviewed.

- TypeScript types and runtime validation included; avoid untyped any
  and unsafe casts.

- Unit tests cover business rules and failure paths.

- API/worker contracts and integration tests updated.

- Authorization and owner-scoping checks included.

- Structured logs redact sensitive values.

- UI includes loading, empty, success and error states where relevant.

- Documentation and environment examples updated.

- Feature is deployable through its service pipeline.
