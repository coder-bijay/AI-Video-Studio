# Universal AI Video Studio — Feature-wise Development Plan, Engineering Tasks & Acceptance Criteria

> Source: `Universal_AI_Video_Studio_Feature_Wise_Task_Breakdown.docx`

Updated for a generic, topic-independent AI video production platform.

## How to use this backlog

The plan is feature- and dependency-based. Each feature is divided into
frontend, backend/data, worker/infrastructure and QA tasks. Convert
these task groups into Azure DevOps/Jira epics, features and stories;
estimates and sprint assignments should be decided by the delivery team.

| **Priority** | **Definition**                                                  |
|--------------|-----------------------------------------------------------------|
| P0           | MVP blocker / safe end-to-end workflow requirement.             |
| P1           | Important for a usable first release; can follow core workflow. |
| P2           | Post-MVP enhancement.                                           |

## 1. Delivery phases

| **Phase** | **Feature**                    | **Outcome**                                             | **Priority** |
|-----------|--------------------------------|---------------------------------------------------------|--------------|
| 0         | Monorepo foundation            | Buildable, testable, independently deployable workspace | P0           |
| 1         | Authentication/workspace       | Secure personal workspace                               | P0           |
| 2         | Generic projects/content items | Topic-independent data model                            | P0           |
| 3         | Global rules/audience          | Reusable settings and policy inheritance                | P0           |
| 4         | AI chat/content understanding  | Natural-language prompt workflow                        | P0           |
| 5         | Research/source management     | Traceable source gathering                              | P0           |
| 6         | Claim verification/gate        | Block unverified factual content                        | P0           |
| 7         | Script studio                  | Structured, bilingual, versioned scripts                | P0           |
| 8         | Voice/image/assets             | Narration and visual assets                             | P0           |
| 9         | Video rendering                | AI animation and template motion                        | P0           |
| 10        | Review/approval                | Exact-revision approval lifecycle                       | P0           |
| 11        | Social connections             | Secure platform OAuth                                   | P1           |
| 12        | Publishing                     | Controlled multi-platform publishing                    | P1           |
| 13        | Dashboard/operations           | Monitoring, notifications and cost visibility           | P1           |
| 14        | Production hardening           | Secure production rollout                               | P0           |

## Phase 0 — Monorepo and infrastructure foundation

**Goal:** Create a shared workspace with independently deployable apps
and workers.

**Priority: P0**

### Repository and tooling

- Initialize pnpm workspace and Turborepo.

- Create apps/web, apps/api, apps/content-worker,
  apps/verification-worker, apps/video-worker and
  apps/publishing-worker.

- Create shared packages: types, validation, API client, database,
  queue, storage, AI/research/verification/video/publishing core, logger
  and config.

- Configure shared TypeScript, ESLint, Prettier, path aliases and
  package boundaries.

- Add root scripts for dev, build, lint, typecheck, test and affected
  builds.

### Local infrastructure

- Add Docker Compose for PostgreSQL, Redis and MinIO with health checks
  and volumes.

- Create independent Dockerfiles for web, API and each worker.

- Include FFmpeg, Chromium/Remotion dependencies and fonts in
  video-worker image.

- Document environment variables and local setup.

### Quality

- Add CI for frozen pnpm install, lint, typecheck and build.

- Set up unit/integration testing conventions and test database.

### Acceptance criteria

- Clean checkout installs and builds with pnpm.

- All services start locally and can build independently.

- PostgreSQL, Redis and MinIO pass health checks.

- CI validates lint, types and builds.

## Phase 1 — Authentication and workspace shell

**Goal:** Secure access to a single personal workspace while enforcing
owner scope.

**Priority: P0**

### Frontend

- Build login, session loading, logout and protected routes.

- Create responsive dashboard shell, navigation, loading/empty/error
  states.

### Backend

- Implement AuthModule and UsersModule.

- Implement login, refresh, logout and current-user APIs.

- Add authentication guards and owner identity context.

- Apply ownerId filtering to every resource service.

### Security and QA

- Use HTTP-only secure cookies, CSRF protection and safe rotation.

- Test expired sessions, refresh races, logout and unauthorized access.

- Test cross-owner ID access denial.

### Acceptance criteria

- User can sign in/out and refresh session safely.

- Protected APIs require authentication.

- All resources are owner-scoped.

## Phase 2 — Generic projects and content items

**Goal:** Replace motorcycle-first projects with topic-independent
project and content-item entities.

**Priority: P0**

### Frontend

- Build project list/create/edit/archive/detail screens.

- Add category, description, audience, language and visual-style
  settings.

- Build content-item list/create flow inside a project.

- Test sample projects: Cat Facts, Science for Kids and Motorcycle
  Reviews.

### Backend/data

- Create Project and ContentItem Prisma models and migrations.

- Implement project/content CRUD APIs, validation and pagination.

- Keep motorcycle-specific data as optional extension models.

### QA

- Test unrelated categories within one workspace.

- Test archive, ownership, validation and pagination.

### Acceptance criteria

- Multiple generic projects can be created.

- Each project can contain multiple content ideas.

- Generic content does not require motorcycle fields.

- Motorcycle use cases remain supported.

## Phase 3 — Global settings, rules and audience profiles

**Goal:** Create reusable defaults with safe project-level overrides.

**Priority: P0**

### Frontend

- Build channel/global settings screens.

- Build versioned content rules editor and activation controls.

- Build audience profile CRUD (age range, reading level, tone, visual
  and safety guidance).

- Show inherited and overridden project settings.

### Backend/data

- Implement ContentRuleSet, ProjectRuleOverride and AudienceProfile
  models/APIs.

- Implement deterministic precedence and resolved-context snapshots.

- Prevent project overrides from weakening mandatory platform
  safety/verification policies.

### QA

- Test inheritance, overrides, activation and immutable snapshots.

### Acceptance criteria

- New projects inherit active global rules.

- Overrides affect only allowed settings.

- Audience profiles are versioned and selectable.

- Past generation context is reproducible.

## Phase 4 — AI chat and content understanding

**Goal:** Convert any natural-language request into a structured content
request.

**Priority: P0**

### Frontend

- Build project-specific chat and conversation history.

- Support prompt, attachments, language and duration preferences.

- Display detected topic, content type, audience, risk and clarification
  requests.

- Show job progress through SSE or polling.

### Backend/AI

- Implement Conversation and Message models/APIs.

- Add OpenAI adapter and structured Zod output schemas.

- Classify factual, fictional, mixed, opinion and instructional content.

- Extract topic, entities, audience, language, deliverables and risk
  signals.

### QA

- Test automotive, animals, education, science, history and fictional
  prompts.

- Test ambiguous prompts and missing required information.

- Treat user/retrieved text as untrusted input.

### Acceptance criteria

- User can chat inside a project.

- System returns validated structured intent.

- Critical ambiguity triggers clarification.

- Conversation history is project-scoped.

## Phase 5 — Research and source management

**Goal:** Gather evidence and create traceable research snapshots for
factual claims.

**Priority: P0**

### Frontend

- Build Research Studio report and progress view.

- Display sources, publisher, dates, URLs and evidence summaries.

- Allow source exclusion/flagging with an audit trail.

### Backend/research worker

- Implement ResearchReport and Source models.

- Implement search/research adapter and source retrieval pipeline.

- Generate research plan using topic, category, risk and freshness
  needs.

- Capture source metadata, retrieval date, URL fingerprint and evidence
  summaries.

- Deduplicate sources and record stale/inaccessible sources.

- Persist immutable research snapshots.

### QA/policy

- Test provenance, source conflicts and inaccessible URLs.

- Define category-specific source preferences and risk-based
  diversity/freshness thresholds.

### Acceptance criteria

- Factual prompts create research reports.

- Every source has provenance metadata.

- Sources are linked to claims/report.

- No citations or sources are fabricated.

## Phase 6 — Claim verification and mandatory gate

**Goal:** Make claim-level verification a server-enforced dependency for
factual scripts.

**Priority: P0**

### Frontend

- Build Verification Studio with claim list, evidence and source links.

- Show VERIFIED, PARTIALLY_VERIFIED, UNVERIFIED, CONTRADICTED, OUTDATED
  and NEEDS_HUMAN_REVIEW states.

- Allow authorized human review with rationale.

- Show blocked status and exact issues preventing generation.

### Backend/verification worker

- Implement FactClaim, ClaimEvidence and VerificationReview models.

- Extract atomic claims from research material.

- Evaluate support, contradiction, source quality, freshness and
  ambiguity.

- Apply category/risk policy rules.

- Finalize immutable verification snapshots.

- Enforce gate in every factual script-generation service/API.

- Re-verify edited claims and reject stale snapshots.

### Safety/QA

- Prove direct API calls cannot bypass the gate.

- Test fictional content bypasses sourcing only for invented events but
  still passes safety checks.

- Test mixed content verifies factual portions.

- Test high-risk claims require human review.

- Test audit history and policy version tracking.

### Acceptance criteria

- Every factual claim has status and evidence.

- Factual script generation blocks until mandatory claims pass.

- Human decisions are auditable.

- Fictional content follows separate policy path.

- Frontend manipulation cannot bypass server-side gate.

## Phase 7 — Script Studio and versioning

**Goal:** Generate editable, structured scripts linked to verified
claims.

**Priority: P0**

### Frontend

- Build scene-based script editor.

- Show hook, narration, text, timing, visual and motion prompts.

- Add English/Nepali variants and version comparison.

- Show source/claim links for factual segments.

### Backend/content worker

- Implement Script and ScriptVersion models.

- Build deterministic context assembly from safety, global rules,
  audience, project overrides, template, topic, research snapshot and
  prompt.

- Generate schema-validated structured scripts.

- Attach claim IDs to factual segments.

- Generate platform titles, descriptions, captions, hashtags and
  thumbnail text.

- Store immutable language-specific versions.

### QA

- Test factual traceability after edits.

- Test bilingual output and translation consistency.

- Test regeneration never overwrites earlier versions.

### Acceptance criteria

- Factual scripts require valid verification snapshots.

- Script contains timed production-ready scenes.

- Factual segments retain claim references.

- Language variants are separately versioned.

## Phase 8 — Voice, image and asset generation

**Goal:** Generate narration and visuals through replaceable providers.

**Priority: P0**

### Frontend

- Build asset generation controls and Media Library.

- Support upload, preview, tags, selection and reuse.

- Add voice selection/pronunciation controls and provenance display.

### Backend/workers

- Implement Asset model and signed upload/confirm APIs.

- Integrate ElevenLabs adapter.

- Integrate image and image-to-video adapters.

- Store provider/model/prompt/source/license/generation metadata.

- Generate timed subtitles.

- Support retries and reuse of successful assets.

### QA

- Validate MIME, signatures, size, private storage and signed URL
  expiry.

- Evaluate Nepali pronunciation and fallback.

- Confirm commercial rights and provider terms.

### Acceptance criteria

- Voiceover generated from script version.

- Assets stored in object storage and linked to content.

- User can upload and reuse media.

- Secrets never reach browser.

## Phase 9 — Video composition and rendering

**Goal:** Render vertical videos using AI animation, template motion or
hybrid composition.

**Priority: P0**

### Frontend

- Build scene timeline/configuration UI.

- Allow AI-animated, template-motion and hybrid modes.

- Display render progress and preview.

### Video worker

- Implement Video and VideoScene with immutable revisions.

- Integrate AI image-to-video generation.

- Build Remotion templates for titles, captions, transitions and
  overlays.

- Use FFmpeg for composition, encoding, audio mix and optional subtitle
  burn-in.

- Support default 9:16, 1080×1920, 30 FPS, H.264/AAC output.

- Validate integrity, duration, dimensions, audio and subtitle timing.

- Clean temporary files and support resumable jobs.

### QA

- Test variable scene durations and mixed render modes.

- Test audio sync, safe areas, subtitles and render recovery.

### Acceptance criteria

- Script version produces a rendered video.

- Both production modes work.

- Output passes technical checks.

- Every new render creates a new revision.

## Phase 10 — Review, editing and exact-revision approval

**Goal:** Bind approval to the exact immutable rendered output.

**Priority: P0**

### Frontend

- Build video preview/review page.

- Allow scene-level edits and regeneration.

- Show revision history and comparisons.

- Add approve/reject with comments.

### Backend

- Implement Approval with video revision and checksum.

- Validate approval against current immutable render.

- Invalidate previous approval after new render.

- Block publishing without valid approval for requested revision.

### QA

- Approve revision N then render N+1; prove N+1 is not approved.

- Test rejected/regenerated lifecycle.

- Test publishing API rejects unapproved revisions.

### Acceptance criteria

- User can preview and revise.

- Approval references exact revision and checksum.

- New render requires new approval.

- Publishing rejects stale approvals.

## Phase 11 — Social account integrations

**Goal:** Securely connect YouTube, Instagram and TikTok accounts.

**Priority: P1**

### Frontend

- Build connected-account list, status, OAuth connect/callback and
  disconnect screens.

- Display platform capabilities and permission requirements.

### Backend

- Implement SocialAccount model and OAuth state validation.

- Implement provider-specific OAuth and token refresh adapters.

- Encrypt tokens; store expiry/scopes/status.

- Implement account health and capability checks.

### QA/compliance

- Verify current API requirements, account eligibility, scopes and app
  review.

- Test expiry, refresh failure, revocation and disconnect.

### Acceptance criteria

- User can connect/disconnect supported accounts.

- Tokens encrypted at rest.

- Missing permissions are visible.

- Platform requirements documented.

## Phase 12 — Publishing and scheduling

**Goal:** Publish only approved revisions and track each destination
independently.

**Priority: P1**

### Frontend

- Build platform selector and metadata review.

- Support per-platform
  title/caption/description/hashtags/thumbnail/privacy.

- Build publish-now and scheduling flows with final confirmation.

- Build history, status, retry and cancel controls.

### Backend/publishing worker

- Implement PublishJob and PublishLog.

- Validate platform capabilities and metadata.

- Require exact-revision approval before accepting publish.

- Use idempotency keys; persist remote IDs and URLs.

- Implement upload, processing polling, scheduling, retries and
  reconciliation.

- Handle partial success across destinations.

### QA

- Test unapproved/stale revision rejection.

- Test duplicate request and retry protection.

- Test partial success and failure recovery.

- Test time zones and platform restrictions.

### Acceptance criteria

- Explicit user confirmation required.

- Only approved exact revision can publish.

- Each platform has independent status/history.

- Retries reconcile rather than blindly duplicate.

## Phase 13 — Dashboard, notifications, monitoring and costs

**Goal:** Provide operational visibility for generation and publishing.

**Priority: P1**

### Frontend

- Show recent projects, content, pending verification/approval and
  publishing.

- Add job-failure, review and publish notifications.

- Show provider usage and estimated cost where available.

### Backend/operations

- Add structured logs and correlation IDs.

- Expose queue depth, job duration, provider failures and render
  metrics.

- Add usage/cost events and aggregation APIs.

- Add cancellation, dead-letter inspection and controlled retry.

### Acceptance criteria

- Dashboard reflects real job states.

- Failures have actionable messages.

- Usage is attributable to project and job.

## Phase 14 — Production hardening and rollout

**Goal:** Deploy services independently with secure operations.

**Priority: P0**

### Infrastructure

- Create separate CI/CD workflows for web, API and workers.

- Configure managed PostgreSQL, Redis and object storage.

- Configure TLS, private networking, secrets management and key
  rotation.

- Add backups and test restore.

- Add health checks, rollback and migration sequencing.

### Security/QA

- Run dependency, container and secret scans.

- Test authorization, uploads, rate limits and prompt-injection
  defenses.

- Test retention/deletion and temp-media cleanup.

- Run end-to-end prompt→verification→render→approval→publish tests.

- Document incidents, provider outage behavior and recovery runbooks.

### Acceptance criteria

- Services deploy independently.

- Production secrets are outside source control.

- Backups/restores are tested.

- Critical end-to-end and security checks pass.

## 2. Cross-cutting engineering tasks

| **Area**             | **Tasks**                                                                                                       |
|----------------------|-----------------------------------------------------------------------------------------------------------------|
| Data integrity       | Foreign keys, owner scope, immutable snapshots, audit events and migration discipline.                          |
| Queue reliability    | Versioned payloads, idempotency, bounded retries/backoff, dead letters, cancellation and graceful shutdown.     |
| Provider abstraction | Typed adapters, capability registry, timeouts, rate limits, fallback and cost tracking.                         |
| Security             | Secret encryption, secure cookies, CSRF, upload validation, SSRF protection, redacted logs and least privilege. |
| Observability        | Correlation IDs, structured logs, metrics, traces, job progress and provider cost/latency.                      |
| Testing              | Unit tests for policy, API/DB integration, worker contract tests and full E2E.                                  |
| Accessibility        | Keyboard navigation, accessible forms/dialogs, readable contrast, captions and responsive UI.                   |
| Localization         | English/Nepali content support, Unicode-safe fonts and subtitle rendering.                                      |
| Rights/compliance    | Source attribution, media licenses, platform policy and child-directed content safeguards.                      |

## 3. Critical end-to-end test scenarios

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

## 4. Suggested backlog epics

| **Epic**   | **Name**                 | **Included feature areas**                                            |
|------------|--------------------------|-----------------------------------------------------------------------|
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

## 5. Dependency and sequencing notes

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

## 6. Definition of done for every feature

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
