# Universal AI Video Studio — Product Requirements, Functional Specification & Technical Architecture

```text
Source: `Universal_AI_Video_Studio_Product_Requirements.docx`
```

Updated for a generic, topic-independent AI video production platform.

## Document purpose

Define a generic platform that turns any topic or prompt into
researched, verified, scripted, narrated, visually composed, reviewed
and publishable short-form videos. The product is not
motorcycle-specific. It supports factual, fictional, educational,
children's, product, animal, science, history, entertainment, tutorial
and other content. Research and verification are mandatory stages for
factual claims.

## 1. Product vision and principles

- Projects represent topics, channels or content series, not a fixed
  domain object.

- Support factual, fictional, mixed, opinion-based and instructional
  content with appropriate policies.

- Make research evidence and claim-level verification traceable and
  auditable.

- Require human approval of the exact rendered video revision before
  publishing.

- Keep web, API and background workers independently deployable.

- Use provider adapters so AI, voice, image/video and social
  integrations can be replaced.

## 2. Supported content categories

| **Category**            | **Examples**                                    | **Special handling**                                                                      |
|-------------------------|-------------------------------------------------|-------------------------------------------------------------------------------------------|
| Automotive/products     | Motorcycle review, car comparison, phone review | Verify specifications, claims, pricing and time-sensitive availability.                   |
| Animals/nature          | Cat facts, pets, wildlife                       | Use credible scientific, veterinary or conservation sources.                              |
| Children's education    | Science for kids, geography, learning           | Verify educational claims; enforce age-appropriate language and safety.                   |
| Science/technology      | Space, AI, engineering                          | Prefer primary research, official documentation and reputable institutions.               |
| History/culture         | Historical explainers, biographies              | Use reputable references and disclose disputed interpretations.                           |
| Entertainment/lifestyle | Travel, hobbies, interesting facts              | Verify real-world assertions; distinguish opinion from fact.                              |
| Fiction/storytelling    | Bedtime stories, cartoons, fantasy              | No sourcing for invented story events; still apply safety, originality and rights checks. |

## 3. Product scope and user model

- Initial deployment is a single personal workspace/account, but every
  record remains owner-scoped for future expansion.

- A Project represents a channel, topic, series or repeatable content
  area, e.g. Cat Facts, Science for Kids or Motorcycle Reviews.

- A ContentItem represents one video idea/subject inside a project.

- Projects define audience, tone, language, visual style, source
  preferences and optional overrides.

- Motorcycle and MotorcycleSpecification remain optional specialized
  entities, never required by the generic project flow.

- Out of initial scope: autonomous publishing without approval,
  foundation-model training, full professional non-linear editing, and
  SaaS billing.

## 4. End-to-end user workflow

1.  Create/select a content project and set category, audience, language
    and defaults.

2.  Enter a natural-language prompt in the project AI chat.

3.  Classify the request as factual, fictional, mixed, opinion or
    instructional; identify audience, risk and freshness needs.

4.  Build a research plan and gather sources for claims requiring
    factual support.

5.  Extract atomic claims and link each to supporting, contradicting or
    contextual evidence.

6.  Run verification and policy checks; route high-risk or ambiguous
    claims to human review.

7.  Display research report, sources, evidence, claim statuses and
    unresolved issues.

8.  Allow factual script generation only when the configured
    verification gate is satisfied.

9.  Generate structured script and scene plan with factual segments
    linked to verified claim IDs.

10. Generate voiceover, images, AI animation and/or template-motion
    scenes.

11. Render and run technical/media validation.

12. Allow scene edits and regeneration; every new render creates a new
    revision.

13. Require approval of the exact video revision and checksum.

14. Review per-platform metadata and explicitly publish or schedule.

15. Track platform-specific status, remote IDs/URLs, errors, retries and
    history.

## 5. Mandatory research and verification

Verification is a core service and server-enforced gate, not just an
instruction in an AI prompt. An AI confidence score alone is not proof.
Store sources and evidence for each factual claim; communicate
uncertainty honestly. Automated verification reduces risk but cannot
guarantee absolute truth.

### 5.1 Content classification

- Classify as FACTUAL, FICTIONAL, MIXED, OPINION or INSTRUCTIONAL.

- Detect category, intended audience/age band, language, geography, time
  sensitivity and risk.

- Separate factual assertions from fictional or creative elements in
  mixed content.

- Request clarification or human review when classification is uncertain
  or risk is high.

### 5.2 Claim statuses and gate behavior

| **Status**         | **Meaning**                                              | **Default**                       |
|--------------------|----------------------------------------------------------|-----------------------------------|
| VERIFIED           | Sufficiently supported by credible, relevant evidence.   | Allowed                           |
| PARTIALLY_VERIFIED | Evidence supports only a narrower/partial claim.         | Blocked until revised/resolved    |
| UNVERIFIED         | No adequate supporting evidence.                         | Blocked                           |
| CONTRADICTED       | Credible evidence conflicts with claim.                  | Blocked; correct/remove           |
| OUTDATED           | Information may have changed or source is stale.         | Blocked until refreshed/qualified |
| NEEDS_HUMAN_REVIEW | High-risk, ambiguous, sensitive or disputed.             | Blocked pending review            |
| NOT_APPLICABLE     | Creative element without a real-world factual assertion. | Allowed if safety checks pass     |

### 5.3 Source and evidence requirements

- Record URL, title, publisher, author if available, publication date,
  retrieval date, source type, fingerprint and metadata.

- Prefer primary sources, official manufacturer/product documentation,
  scientific institutions, peer-reviewed research and recognized
  educational organizations.

- Use multiple independent sources for important, disputed or
  high-impact claims when feasible.

- Record concise evidence summaries and whether evidence supports,
  contradicts or contextualizes a claim.

- Detect stale, duplicate, inaccessible and conflicting sources.

- Never fabricate sources, citations, quotes, specifications or research
  findings.

- Set source-count/diversity and freshness thresholds by claim risk and
  category rather than one universal threshold.

### 5.4 Hard verification gate

- Every factual script-generation job must reference a completed
  ResearchReport and immutable verification snapshot.

- All mandatory factual claims must be VERIFIED, or explicitly
  removed/reworded so the script no longer asserts them.

- NEEDS_HUMAN_REVIEW claims require a recorded decision before
  proceeding.

- Fictional story events may bypass factual sourcing, but must pass
  safety, age-appropriateness, originality and rights checks.

- Editing or regenerating factual meaning invalidates verification for
  affected claims.

- Recheck freshness for time-sensitive claims before rendering according
  to policy.

- Persist reviewer/decision, timestamp, policy version and sources
  considered.

- Enforce gate in API/service layer; never rely on frontend-only
  blocking.

## 6. Content generation and script requirements

- Structured output: hook, intro, narration, key points, scene sequence,
  timing, on-screen text, visual prompts, motion prompts, transitions,
  CTA and ending.

- Link factual script segments to verified claim IDs.

- Generate title, description, caption, hashtags, thumbnail text and
  platform metadata.

- Support English and Nepali variants with separate script, voiceover,
  subtitle, video and metadata outputs.

- Allow global content rules, project overrides, templates and custom
  instructions.

- Version scripts immutably; never overwrite approved artifacts.

## 7. Voice, visuals and video production

| **Area**        | **Requirement**                                                                              |
|-----------------|----------------------------------------------------------------------------------------------|
| Voice           | ElevenLabs adapter; configurable voice IDs, language, pace, tone and pronunciation guidance. |
| Visuals         | Image-generation and image-to-video adapters; allow user-uploaded assets.                    |
| Template motion | Remotion + FFmpeg for typography, pan/zoom, transitions, overlays and reusable layouts.      |
| Hybrid          | Combine AI animation, template motion, supplied footage and static assets.                   |
| Default output  | Vertical 9:16, 1080×1920, 30 FPS, MP4, H.264 video, AAC audio; configurable.                 |
| Duration        | Approximately 60 seconds by default; configurable.                                           |
| Subtitles       | Timed subtitle tracks and language-specific variants.                                        |
| Validation      | Check duration, dimensions, FPS, audio, subtitle timing, file integrity and safe areas.      |
| Provenance      | Store provider, model, prompt, source/license, generation job and asset association.         |

AI visuals must not falsely depict real product features or evidence.
For factual product content, use verified reference material for factual
details and treat illustrative AI scenes as illustrative.

## 8. Review, approval and publishing

- Review research, script, scene assets, narration, subtitles and
  rendered video.

- Scene edits/regeneration create a new revision.

- Approval references exact immutable video revision and media checksum.

- Any new render invalidates approval for the prior revision; approval
  never transfers.

- Publishing is blocked unless the exact revision is approved and
  platform checks pass.

- Require final confirmation for each publish/schedule action.

- Track destination metadata, account, status, remote post ID, URL,
  timestamps, errors and retries.

- Use idempotency and reconciliation to reduce duplicate posts.

- Integrate YouTube, Instagram and TikTok through separate adapters;
  validate current API eligibility and review requirements before
  implementation.

## 9. Frontend feature modules

| **Module**          | **Responsibilities**                                                                      |
|---------------------|-------------------------------------------------------------------------------------------|
| Dashboard           | Project overview, jobs, pending verification/review, videos, publishing and cost summary. |
| Projects            | Create/edit/archive generic projects; category, audience, language, style and rules.      |
| Content Workspace   | Project chat, prompt history, attachments and classification.                             |
| Research Studio     | Research plan, source library, claims, evidence and snapshots.                            |
| Verification Studio | Claim status, evidence review, conflict resolution and human decisions.                   |
| Content Rules       | Versioned global rules, safety policies and project overrides.                            |
| Audience Profiles   | Age range, reading level, tone, visual complexity and safety settings.                    |
| Script Studio       | Structured scripts, language variants, editing, versions and claim traceability.          |
| Video Studio        | Scenes, assets, voiceover, animation mode, rendering and regeneration.                    |
| Review & Approval   | Preview, revision comparison, approve/reject and audit history.                           |
| Media Library       | Images, audio, video, thumbnails, subtitles and provenance.                               |
| Integrations        | Provider credentials, social OAuth accounts, connection status and capabilities.          |
| Publishing          | Platform metadata, schedule, publish, status, retry and history.                          |
| Settings            | Channel identity, providers, research/verification policy and defaults.                   |

## 10. Technology and architecture

| **Layer**        | **Technology**                                    |
|------------------|---------------------------------------------------|
| Monorepo         | pnpm workspaces + Turborepo                       |
| Frontend         | Next.js App Router + TypeScript + Tailwind CSS    |
| Backend          | Node.js + NestJS + TypeScript                     |
| Database         | PostgreSQL + Prisma                               |
| Queue/cache      | Redis + BullMQ                                    |
| Object storage   | S3-compatible; MinIO local, managed S3 production |
| Progress         | SSE; WebSockets only if bidirectional needs arise |
| Video            | Remotion + FFmpeg                                 |
| AI text/research | OpenAI adapter; configurable model                |
| Voice            | ElevenLabs adapter                                |
| UI data          | TanStack Query + Zustand                          |
| Forms            | React Hook Form + Zod                             |

### 10.1 Independently deployable applications

| **Application**          | **Responsibility**                                                                                     |
|--------------------------|--------------------------------------------------------------------------------------------------------|
| apps/web                 | Next.js user interface.                                                                                |
| apps/api                 | NestJS REST API, auth, authorization and orchestration.                                                |
| apps/content-worker      | Prompt understanding, research planning, source ingestion, claim extraction, scripts and translations. |
| apps/verification-worker | Evidence comparison, source quality/freshness, claim decisions and verification results.               |
| apps/video-worker        | Voice/image orchestration, animation, Remotion, FFmpeg and media validation.                           |
| apps/publishing-worker   | OAuth refresh, uploads, scheduling, status polling, retries and reconciliation.                        |

### 10.2 Monorepo structure

```text
universal-ai-video-studio/
├── apps/{web,api,content-worker,verification-worker,video-worker,publishing-worker}/
├── packages/{shared-types,validation,api-client,database,queue,storage,
│             ai-core,research-core,verification-core,video-core,publishing-core,
│             logger,config,eslint-config,typescript-config}/
├── prisma/
├── infrastructure/
├── .github/workflows/
├── docker-compose.yml
├── pnpm-workspace.yaml
├── turbo.json
└── package.json
```

## 11. NestJS backend modules

| **Module**                      | **Responsibility**                                            |
|---------------------------------|---------------------------------------------------------------|
| Auth / Users                    | Session, profile and owner identity.                          |
| Projects / ContentItems         | Generic project and content item lifecycle.                   |
| Conversations                   | Project chat and prompt history.                              |
| ContentRules / AudienceProfiles | Reusable global policies and audience profiles.               |
| Research / Sources              | Research reports, source records and retrieval metadata.      |
| Verification                    | Claims, evidence, policy, human reviews and generation gate.  |
| Scripts                         | Structured script generation, versions and language variants. |
| AI / Integrations               | Provider abstraction, credentials and model configuration.    |
| Assets                          | Signed uploads, media metadata, storage and lifecycle.        |
| Videos / Approvals              | Scenes, renders, revisions and exact-version approvals.       |
| SocialAccounts                  | OAuth connections, scopes and account status.                 |
| Publishing                      | Metadata, publish/schedule requests and history.              |
| Jobs / Notifications            | Job status, cancellation, SSE and notifications.              |
| Dashboard / Health              | Aggregations, health and readiness endpoints.                 |

## 12. Database entities

| **Entity**              | **Core fields / relationships**                                                                 |
|-------------------------|-------------------------------------------------------------------------------------------------|
| User                    | Identity and ownership root.                                                                    |
| Project                 | ownerId, name, description, category, audienceProfileId, defaultLanguage, status, settings.     |
| ContentItem             | projectId, prompt, topic, contentType, category, riskLevel, languages, status.                  |
| Conversation / Message  | projectId, contentItemId, role, content, attachments, timestamp.                                |
| ContentRuleSet          | scope, version, rules JSON, active, ownerId.                                                    |
| ProjectRuleOverride     | projectId, ruleSetId, override JSON, version.                                                   |
| AudienceProfile         | ageRange, readingLevel, tone, visual guidance, safety rules.                                    |
| ResearchReport          | contentItemId, status, research snapshot, policy version, completion time.                      |
| Source                  | URL, title, publisher, author, dates, type, fingerprint and metadata.                           |
| FactClaim               | reportId, claim text, normalized claim, type, status, risk and freshness.                       |
| ClaimEvidence           | claimId, sourceId, SUPPORTS/CONTRADICTS/CONTEXT, summary and locator.                           |
| VerificationReview      | claimId, reviewer type, decision, rationale, policy version and time.                           |
| Script / ScriptVersion  | contentItemId, version, language, structured content, research report and status.               |
| Asset                   | ownerId, projectId, type, storageKey, MIME, size, checksum, source/license metadata.            |
| Video / VideoScene      | scriptVersionId, revision, render status, checksum, output settings; scene order/timing/assets. |
| Approval                | videoId, revision, checksum, decision, reviewer and timestamp.                                  |
| SocialAccount           | platform identity, encrypted tokens, expiry, scopes and status.                                 |
| PublishJob / PublishLog | video revision, platform, account, idempotency key, status, remote ID/URL and errors.           |
| GenerationJob           | job type, owner, entity, status, progress, attempts and provider/model metadata.                |

Use UUID/cuid IDs, explicit enums, foreign keys and indexes for
owner/status/project/date. Add unique constraints for script versions,
scene sequence, social identities and publishing idempotency. Store
media binaries in object storage, not PostgreSQL.

## 13. API contract outline

Base path: /api/v1. Protected endpoints must authenticate and enforce
owner-scoped access.

| **Area**      | **Representative endpoints**                                                                                          |
|---------------|-----------------------------------------------------------------------------------------------------------------------|
| Auth          | POST /auth/login, POST /auth/refresh, POST /auth/logout, GET /auth/me                                                 |
| Projects      | GET/POST /projects, GET/PATCH/DELETE /projects/{id}                                                                   |
| Content items | GET/POST /projects/{id}/content-items, GET/PATCH /content-items/{id}                                                  |
| Chat          | POST /content-items/{id}/conversations, POST /conversations/{id}/messages                                             |
| Research      | POST /content-items/{id}/research, GET /research-reports/{id}, GET /research-reports/{id}/sources                     |
| Verification  | GET /research-reports/{id}/claims, PATCH /claims/{id}, POST /claims/{id}/review, POST /research-reports/{id}/finalize |
| Scripts       | POST /content-items/{id}/scripts/generate, GET /scripts/{id}/versions, PATCH /script-versions/{id}                    |
| Videos        | POST /script-versions/{id}/generate-video, GET /videos/{id}, PATCH /videos/{id}/scenes                                |
| Approvals     | POST /videos/{id}/revisions/{revision}/approve or /reject                                                             |
| Assets        | POST /assets/upload-url, POST /assets/confirm, GET /assets, DELETE /assets/{id}                                       |
| Social        | GET /social-accounts, POST /social-accounts/{platform}/connect, DELETE /social-accounts/{id}                          |
| Publishing    | POST /videos/{id}/publish, POST /videos/{id}/schedule, GET /publish-jobs, POST /publish-jobs/{id}/retry               |
| Jobs/settings | GET /jobs/{id}, POST /jobs/{id}/cancel, GET/PATCH /settings/global, CRUD /content-rules and /audience-profiles        |

- Long-running tasks return 202 Accepted with jobId and status; clients
  poll or subscribe to SSE.

- Version queue payload schemas; include correlationId, ownerId and
  entityId.

- Never put raw credentials or tokens in queue payloads or logs.

## 14. Context assembly and inheritance

```text
1. Platform safety and system constraints
2. Active global content rules
3. Global research / verification policy
4. Selected audience profile
5. Project defaults and project rule overrides
6. Selected content template
7. Topic, user-provided facts and assets
8. Approved research + verification snapshot
9. Current user prompt
10. Output schema, language and platform requirements
```

- Project overrides can refine defaults but cannot weaken mandatory
  safety or verification constraints.

- Snapshot resolved rule versions, audience/template versions, research
  snapshot, prompt, provider/model and output schema for every
  generation.

## 15. Security, privacy and compliance

- Secure HTTP-only session cookies, short-lived access credentials as
  applicable, CSRF protection and safe rotation.

- Encrypt provider credentials and social tokens at rest; support key
  rotation.

- Never expose secrets in frontend bundles, logs, prompts, errors or
  queue payloads.

- Validate upload MIME, file signature, size and malware policy; use
  private buckets and signed URLs.

- Apply owner-level authorization to projects, sources, assets, scripts,
  videos, jobs and publishing records.

- Treat user prompts and retrieved web content as untrusted data;
  protect source fetching against SSRF.

- Respect copyright, licenses, platform terms, privacy rules and
  children's-content requirements.

- Define retention/deletion for temporary media, extracts, generated
  assets and user content.

## 16. Reliability, observability and cost

- Durable queues, bounded retries with backoff, dead-letter handling,
  cancellation and graceful shutdown.

- Idempotent or safely resumable jobs; provider concurrency and rate
  limits.

- Track requestId, jobId, projectId, contentItemId, provider/model,
  latency, token/media usage and estimated cost.

- Monitor queue depth, job age, failures, render duration, storage,
  upload errors and publishing reconciliation.

- Use timeouts and circuit breakers for external providers; show cost
  estimates before expensive work where possible.

## 17. Environment variables (examples)

```text
NODE_ENV=development
PORT=4000
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/universal_video
REDIS_URL=redis://localhost:6379
WEB_URL=http://localhost:3000
JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=
ENCRYPTION_KEY=
S3_ENDPOINT=http://localhost:9000
S3_REGION=us-east-1
S3_BUCKET=universal-video-assets
S3_ACCESS_KEY=
S3_SECRET_KEY=
OPENAI_API_KEY=
OPENAI_MODEL=
ELEVENLABS_API_KEY=
ELEVENLABS_MODEL=
IMAGE_PROVIDER_API_KEY=
VIDEO_PROVIDER_API_KEY=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
INSTAGRAM_CLIENT_ID=
INSTAGRAM_CLIENT_SECRET=
TIKTOK_CLIENT_KEY=
TIKTOK_CLIENT_SECRET=
CONTENT_WORKER_CONCURRENCY=2
VERIFICATION_WORKER_CONCURRENCY=2
VIDEO_WORKER_CONCURRENCY=1
PUBLISH_WORKER_CONCURRENCY=2
FFMPEG_PATH=
TEMP_STORAGE_PATH=/tmp/universal-video
```

Values are placeholders. Never commit real secrets. NEXT_PUBLIC
variables are public and must not contain credentials.

## 18. Docker, deployment and CI/CD

- Local Compose: PostgreSQL, Redis, MinIO, API, web and workers.

- Independent Dockerfiles and deployment artifacts for web, API and
  every worker.

- Video worker includes FFmpeg, Chromium/Remotion dependencies and
  required fonts.

- Use non-root containers, pinned Node LTS/pnpm, health checks and
  graceful shutdown.

- Production uses managed database/Redis/object storage, TLS, private
  networking, backups and tested restore.

- Separate path-aware CI workflows; frozen install → lint → typecheck →
  tests → build → scan → image push → migration/deploy → health checks.

- Use affected builds and caching; version shared contracts and queue
  payloads for independently deployed services.

## 19. MVP acceptance criteria

- Create generic projects for unrelated topics without schema/code
  changes.

- Support factual, fictional, mixed and educational requests.

- Classify content and extract factual claims requiring verification.

- Every factual claim has traceable source/evidence and a verification
  status.

- Factual script generation is blocked until all mandatory claims pass.

- Fictional content follows safety, age-appropriateness, originality and
  rights checks.

- User can inspect research, resolve issues and record human review.

- Scripts support structured scenes, English/Nepali variants, versioning
  and claim traceability.

- Voice, visual, AI animation and template-motion generation work
  asynchronously.

- User can preview, edit, regenerate and download videos.

- Approval is tied to exact video revision/checksum; new renders require
  new approval.

- Publishing requires approval and explicit confirmation; per-platform
  results are tracked.

- Retries are safe against duplicate posts where platform APIs permit
  reconciliation.

- All resources are owner-scoped and secrets remain encrypted.

## 20. Decisions to validate before implementation

- Research/search provider, source retrieval rights, rate limits and
  freshness policies.

- Image-to-video provider based on quality, cost, latency, commercial
  rights and API reliability.

- ElevenLabs Nepali pronunciation quality and fallback.

- Current YouTube, Instagram and TikTok API eligibility, permissions,
  account restrictions and app review.

- Risk tiers and claim types requiring mandatory human review.

- Children's age bands, privacy obligations and jurisdiction-specific
  child-directed publishing requirements.
