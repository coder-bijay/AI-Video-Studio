# Architecture — Universal AI Video Studio

Summary of PRD §10–§14. The full source is [requirements/PRD.md](requirements/PRD.md).

## System overview

```text
                 ┌──────────────┐  REST /api/v1 + SSE   ┌──────────────┐
  Browser ─────▶ │   apps/web   │ ────────────────────▶ │   apps/api   │──▶ PostgreSQL (Prisma)
                 │  (Next.js)   │                       │   (NestJS)   │──▶ S3 / MinIO (signed URLs)
                 └──────────────┘                       └──────┬───────┘
                                                               │ BullMQ jobs (Redis), 202 + jobId
            ┌───────────────────────┬──────────────────────────┼─────────────────────────┐
            ▼                       ▼                          ▼                         ▼
   content-worker        verification-worker            video-worker            publishing-worker
   classify, research,   evidence, source quality,      ElevenLabs, image/      OAuth refresh, upload,
   claims, scripts,      freshness, claim status,       img→video, Remotion,    schedule, poll, retry,
   translations          snapshots                      FFmpeg, validation      reconcile
            │                       │                          │                         │
            └──── provider adapters: OpenAI · search · ElevenLabs · image/video · YouTube/IG/TikTok
```

Each app is deployed on its own (own Dockerfile and own CI workflow). They share typed contracts from `packages/*`.

## Tech stack

| Layer       | Technology                                                                                   |
| ----------- | -------------------------------------------------------------------------------------------- |
| Monorepo    | pnpm workspaces + Turborepo                                                                  |
| Frontend    | Next.js App Router, TypeScript, Tailwind CSS, TanStack Query, Zustand, React Hook Form + Zod |
| Backend     | Node.js + NestJS + TypeScript                                                                |
| Database    | PostgreSQL + Prisma                                                                          |
| Queue/cache | Redis + BullMQ                                                                               |
| Storage     | S3-compatible (MinIO locally, managed S3 in production)                                      |
| Progress    | SSE (WebSockets only if two-way messaging is needed)                                         |
| Video       | Remotion + FFmpeg                                                                            |
| AI          | OpenAI adapter (model is configurable) · ElevenLabs voice adapter                            |

## Folder structure

```text
AI-VIDEO-STUDIO/
├── apps/
│   ├── web/                    # Next.js UI
│   ├── api/                    # NestJS REST API + orchestration + verification gate
│   ├── content-worker/         # classify, research plan, sources, claims, scripts, translation
│   ├── verification-worker/    # evidence, quality/freshness, claim decisions, snapshots
│   ├── video-worker/           # voice, images, img→video, Remotion, FFmpeg, validation
│   └── publishing-worker/      # OAuth refresh, upload, schedule, polling, reconcile
├── packages/
│   ├── shared-types/  validation/  api-client/  database/  queue/  storage/
│   ├── ai-core/  research-core/  verification-core/  video-core/  publishing-core/
│   └── logger/  config/  eslint-config/  typescript-config/
├── prisma/                     # schema.prisma + migrations
├── infrastructure/             # Dockerfiles, deploy manifests
├── docs/
│   ├── requirements/           # PRD.md, TASK-BREAKDOWN.md (from the source .docx files)
│   ├── features/               # one task file per phase/feature branch
│   └── ARCHITECTURE.md
├── .github/workflows/          # path-aware CI per app
├── docker-compose.yml          # postgres, redis, minio, api, web, workers   (Phase 0)
├── pnpm-workspace.yaml · turbo.json · package.json                         (Phase 0)
└── .env.example
```

## End-to-end pipeline

```text
Project → ContentItem → Chat prompt → Classify (FACTUAL/FICTIONAL/MIXED/OPINION/INSTRUCTIONAL)
 → Research plan → Sources → Atomic claims + evidence → Verification (+ human review)
 → ┃ HARD GATE (server-side) ┃ → Structured script (claim IDs) → Voice / visuals / animation
 → Render (new immutable revision) → Validate → Approve exact revision + checksum
 → Confirm → Publish / schedule per platform → Track status, retries, reconciliation
```

## Claim statuses (PRD §5.2)

| Status             | Gate                                             |
| ------------------ | ------------------------------------------------ |
| VERIFIED           | Allowed                                          |
| PARTIALLY_VERIFIED | Blocked until revised or resolved                |
| UNVERIFIED         | Blocked                                          |
| CONTRADICTED       | Blocked: correct or remove the claim             |
| OUTDATED           | Blocked until refreshed or qualified             |
| NEEDS_HUMAN_REVIEW | Blocked until a review decision is recorded      |
| NOT_APPLICABLE     | Allowed (creative element) if safety checks pass |

## Data model

| Entity                               | Core fields / relations                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------ |
| User                                 | identity and ownership root                                                                |
| Project                              | ownerId, name, description, category, audienceProfileId, defaultLanguage, status, settings |
| ContentItem                          | projectId, prompt, topic, contentType, category, riskLevel, languages, status              |
| Conversation / Message               | projectId, contentItemId, role, content, attachments, timestamp                            |
| ContentRuleSet / ProjectRuleOverride | scope, version, rules JSON, active / projectId, ruleSetId, override JSON                   |
| AudienceProfile                      | ageRange, readingLevel, tone, visual guidance, safety rules                                |
| ResearchReport                       | contentItemId, status, research snapshot, policy version, completedAt                      |
| Source                               | url, title, publisher, author, dates, type, fingerprint, metadata                          |
| FactClaim                            | reportId, text, normalized, type, status, risk, freshness                                  |
| ClaimEvidence                        | claimId, sourceId, SUPPORTS/CONTRADICTS/CONTEXT, summary, locator                          |
| VerificationReview                   | claimId, reviewerType, decision, rationale, policyVersion, time                            |
| Script / ScriptVersion               | contentItemId, version, language, structured content, researchReport, status               |
| Asset                                | ownerId, projectId, type, storageKey, mime, size, checksum, source/license                 |
| Video / VideoScene                   | scriptVersionId, revision, renderStatus, checksum, output settings / order, timing, assets |
| Approval                             | videoId, revision, checksum, decision, reviewer, timestamp                                 |
| SocialAccount                        | platform identity, encrypted tokens, expiry, scopes, status                                |
| PublishJob / PublishLog              | video revision, platform, account, idempotencyKey, status, remote ID/URL, errors           |
| GenerationJob                        | type, owner, entity, status, progress, attempts, provider/model                            |
| Motorcycle / MotorcycleSpecification | _optional_ extension, never needed by the generic flow                                     |

Rules: use UUID or cuid IDs, explicit enums, foreign keys, and indexes on owner, status, project and date.
Add unique constraints on (script, version), (video, scene sequence), social identity, and publish idempotency key.
Store media files in object storage, never in PostgreSQL.

## Context assembly order (PRD §14)

1. Platform safety 2. Global content rules 3. Research/verification policy 4. Audience profile
2. Project defaults and overrides 6. Template 7. Topic, user facts and assets 8. Approved research snapshot
3. User prompt 10. Output schema, language and platform.

Overrides can refine these layers but can never weaken safety or verification.
Every generation stores a snapshot of the resolved context.
