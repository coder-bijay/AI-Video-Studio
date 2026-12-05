# Entity–relationship diagram

Source of truth: [`packages/database/prisma/schema.prisma`](../packages/database/prisma/schema.prisma) (PostgreSQL via Prisma).
30 tables, 25 enums. Every user-facing row is owner-scoped: it hangs off `User` directly (`ownerId`) or through `Project`.
Media binaries live in object storage (S3/MinIO); the database stores only `storageKey`, checksum and metadata.

**How to read the diagrams**

| Notation | Meaning |
| --- | --- |
| `\|\|--o{` | one to zero-or-many |
| `\|o--o{` | optional (nullable FK) to zero-or-many |
| `\|\|--o\|` | one to zero-or-one |
| dotted line `..` | logical link stored as an id / id array **without** a database foreign key (checked in application code) |
| `PK` / `FK` / `UK` | primary key / foreign key / unique |

Sections: [Overview](#1-overview-all-tables) · [Accounts & security](#2-accounts-sessions-and-security) · [Projects & content](#3-projects-ideas-and-rules) · [Research & verification](#4-research-and-fact-verification) · [Script, video & approval](#5-script-video-and-approval) · [Media](#6-media-assets) · [Publishing](#7-publishing) · [Operations](#8-jobs-usage-and-audit) · [Motorcycle extension](#9-optional-motorcycle-extension) · [Delete behaviour](#10-what-a-delete-removes) · [Enums](#11-enums)

---

## 1. Overview (all tables)

```mermaid
erDiagram
  User ||--o{ Session : "logs in with"
  User ||--o{ Project : owns
  User ||--o{ AudienceProfile : owns
  User ||--o{ ContentRuleSet : owns
  User ||--o{ Asset : owns
  User ||--o{ SocialAccount : connects
  User ||--o{ Channel : names
  Channel |o--o{ SocialAccount : groups
  User ||--o{ ProviderCredential : stores
  User ||--o{ GenerationJob : runs
  User ||--o{ UsageEvent : incurs
  User ||--o{ AuditEvent : "is audited by"
  User ||--o{ OAuthState : starts
  User ||--o{ Approval : "decides (reviewer)"
  User |o--o{ VerificationReview : "reviews (human)"
  User ||..o{ Source : "owns (ownerId, no FK)"

  AudienceProfile |o--o{ Project : "targets"
  Project ||--o{ ContentItem : contains
  Project ||--o{ Conversation : has
  Project ||--o{ ProjectRuleOverride : overrides
  Project |o--o{ Asset : groups
  ContentRuleSet ||--o{ ProjectRuleOverride : "is overridden by"

  ContentItem |o--o{ Conversation : "discussed in"
  Conversation ||--o{ Message : has
  ContentItem ||--o{ ResearchReport : "researched in"
  ContentItem ||--o{ Script : has
  ContentItem ||--o| Motorcycle : "optional extension"
  ContentItem }o..o{ Asset : "mediaAssetIds"

  ResearchReport ||--o{ FactClaim : extracts
  FactClaim ||--o{ ClaimEvidence : "backed by"
  Source ||--o{ ClaimEvidence : cited
  FactClaim ||--o{ VerificationReview : "decided by"

  Script ||--o{ ScriptVersion : versions
  ResearchReport |o--o{ ScriptVersion : "verified snapshot for"
  ScriptVersion ||--o{ Video : "rendered as"
  Video ||--o{ VideoScene : "made of"
  Asset |o--o{ VideoScene : "shown in"
  VideoScene }o..o{ FactClaim : "claimIds"
  Video ||--o{ Approval : "approved via"

  Video ||--o{ PublishJob : "published by"
  SocialAccount ||--o{ PublishJob : "posts to"
  Asset |o--o{ PublishJob : "thumbnail for"
  PublishJob ||--o{ PublishLog : logs

  Motorcycle ||--o{ MotorcycleSpecification : has
  MotorcycleSpecification }o..o| FactClaim : "claimId"
```

---

## 2. Accounts, sessions and security

```mermaid
erDiagram
  User ||--o{ Session : "logs in with"
  User ||--o{ ProviderCredential : stores
  User ||--o{ OAuthState : starts

  User {
    String id PK "cuid"
    String email UK
    String name "nullable display name"
    String passwordHash "bcrypt"
    DateTime deletionRequestedAt "nullable; set = login blocked, worker erases"
    DateTime createdAt
    DateTime updatedAt
  }
  Session {
    String id PK
    String userId FK
    String tokenHash "HMAC of current refresh token (single use)"
    String previousTokenHash "nullable; benign refresh race window"
    DateTime rotatedAt
    DateTime lastUsedAt
    DateTime expiresAt "idle expiry, slides"
    DateTime absoluteExpiresAt
    DateTime revokedAt "nullable"
    String revokedReason "nullable"
    String userAgent "nullable"
    DateTime createdAt
  }
  ProviderCredential {
    String id PK
    String ownerId FK "UK with provider"
    String provider "UK with ownerId"
    String secretEnc "AES-256-GCM"
    DateTime createdAt
    DateTime updatedAt
  }
  OAuthState {
    String id PK
    String ownerId FK
    Platform platform
    String state UK
    String codeVerifier "PKCE"
    DateTime expiresAt
    DateTime createdAt
  }
```

---

## 3. Projects, ideas and rules

```mermaid
erDiagram
  User ||--o{ Project : owns
  User ||--o{ AudienceProfile : owns
  User ||--o{ ContentRuleSet : owns
  AudienceProfile |o--o{ Project : targets
  Project ||--o{ ContentItem : contains
  Project ||--o{ Conversation : has
  Project ||--o{ ProjectRuleOverride : overrides
  ContentRuleSet ||--o{ ProjectRuleOverride : "is overridden by"
  ContentItem |o--o{ Conversation : "discussed in"
  Conversation ||--o{ Message : has

  AudienceProfile {
    String id PK
    String ownerId FK
    String name
    Int ageMin "nullable"
    Int ageMax "nullable"
    String readingLevel "nullable"
    String tone "nullable"
    String visualGuidance "nullable"
    Json safetyRules "array"
    Int version
    DateTime createdAt
    DateTime updatedAt
  }
  Project {
    String id PK
    String ownerId FK
    String name
    String description "nullable"
    ContentCategory category
    String audienceProfileId FK "nullable"
    String defaultLanguage "en"
    String_array languages "ISO codes, e.g. en, ne, hi"
    String tone "nullable"
    String visualStyle "nullable"
    ProjectStatus status "ACTIVE or ARCHIVED"
    Json settings "voice, durations, hashtags..."
    DateTime createdAt
    DateTime updatedAt
  }
  ContentItem {
    String id PK
    String projectId FK
    String prompt "the owner's idea"
    String topic "nullable, from classification"
    ContentType contentType "nullable"
    ContentCategory category "nullable"
    RiskLevel riskLevel "nullable"
    Boolean timeSensitive
    String audience "nullable"
    String_array languages
    Boolean safetyChecked "owner's safety review"
    Json voiceSettings "nullable per-item voice override"
    Int targetDurationSec "nullable, 10-600"
    String_array mediaAssetIds "ordered Asset ids, no FK"
    ContentItemStatus status
    DateTime createdAt
    DateTime updatedAt
  }
  Conversation {
    String id PK
    String projectId FK
    String contentItemId FK "nullable"
    String title "nullable"
    DateTime createdAt
  }
  Message {
    String id PK
    String conversationId FK
    MessageRole role
    String content
    Json attachments "array"
    DateTime createdAt
  }
  ContentRuleSet {
    String id PK
    String ownerId FK "UK with name, version"
    String name
    RuleScope scope
    Int version
    Json rules
    Boolean active
    DateTime createdAt
  }
  ProjectRuleOverride {
    String id PK
    String projectId FK "UK with ruleSetId, version"
    String ruleSetId FK
    Json override "cannot weaken NEVER_WEAKEN rules"
    Int version
    DateTime createdAt
  }
```

---

## 4. Research and fact verification

The hard gate: a factual script needs a `FINALIZED` report whose mandatory, non-removed claims are all `VERIFIED`.

```mermaid
erDiagram
  ContentItem ||--o{ ResearchReport : "researched in"
  ResearchReport ||--o{ FactClaim : extracts
  FactClaim ||--o{ ClaimEvidence : "backed by"
  Source ||--o{ ClaimEvidence : cited
  FactClaim ||--o{ VerificationReview : "decided by"
  User |o--o{ VerificationReview : "reviewer (null = system)"

  ResearchReport {
    String id PK
    String contentItemId FK
    ResearchStatus status
    Json researchPlan "queries"
    Json snapshot "nullable; immutable once FINALIZED"
    String snapshotId UK "nullable"
    String policyVersion "nullable"
    DateTime completedAt "nullable"
    String error "nullable, shown to owner"
    DateTime createdAt
  }
  FactClaim {
    String id PK
    String reportId FK
    String text
    String normalizedText "meaning change resets to UNVERIFIED"
    ClaimType type
    ClaimStatus status
    Boolean mandatory
    Boolean removed
    RiskLevel riskLevel
    Boolean timeSensitive
    DateTime checkedAt "nullable"
    DateTime createdAt
    DateTime updatedAt
  }
  Source {
    String id PK
    String ownerId "UK with fingerprint; no FK"
    String url
    String title
    String publisher "nullable"
    String author "nullable"
    DateTime publishedAt "nullable"
    DateTime retrievedAt
    SourceType type
    String fingerprint "dedupe key"
    Boolean accessible
    Json metadata
  }
  ClaimEvidence {
    String id PK
    String claimId FK "UK with sourceId"
    String sourceId FK
    EvidenceRelation relation
    String summary
    String locator "nullable"
    Boolean excluded
    String excludeReason "nullable"
    DateTime createdAt
  }
  VerificationReview {
    String id PK
    String claimId FK
    ReviewerType reviewerType
    String reviewerId FK "nullable"
    ReviewDecision decision
    ClaimStatus resultingStatus
    String rationale
    String policyVersion
    String_array sourcesConsidered
    DateTime createdAt
  }
```

---

## 5. Script, video and approval

Approval binds to one immutable `Video` revision **and** its checksum; a new render never inherits it.

```mermaid
erDiagram
  ContentItem ||--o{ Script : has
  Script ||--o{ ScriptVersion : versions
  ResearchReport |o--o{ ScriptVersion : "snapshot used"
  ScriptVersion ||--o{ Video : "rendered as"
  Video ||--o{ VideoScene : "made of"
  Asset |o--o{ VideoScene : "shown in"
  VideoScene }o..o{ FactClaim : "claimIds (no FK)"
  Video ||--o{ Approval : "approved via"
  User ||--o{ Approval : reviewer

  Script {
    String id PK
    String contentItemId FK
    DateTime createdAt
  }
  ScriptVersion {
    String id PK
    String scriptId FK "UK with language, version"
    Int version
    String language
    Json content "StructuredScript: hook, scenes, cta, metadata"
    String researchReportId FK "nullable"
    Json generationContext "resolved rules, audience, model, prompt"
    ScriptStatus status
    DateTime createdAt
  }
  Video {
    String id PK
    String scriptVersionId FK "UK with revision"
    Int revision
    RenderStatus renderStatus
    Json outputSettings "template, captions, title card..."
    String storageKey "nullable"
    String checksum "nullable sha256"
    Float durationSec "nullable"
    Json validation "technical checks"
    String error "nullable"
    DateTime mediaPurgedAt "nullable; retention removed media"
    DateTime createdAt
    DateTime updatedAt
  }
  VideoScene {
    String id PK
    String videoId FK "UK with order"
    Int order
    Float durationSec
    String narration
    String onScreenText "nullable"
    String visualPrompt "nullable"
    String motionPrompt "nullable"
    String transition "nullable"
    SceneMode mode
    String_array claimIds "FactClaim ids, no FK"
    String assetId FK "nullable"
  }
  Approval {
    String id PK
    String videoId FK
    Int revision "must match Video.revision"
    String checksum "must match Video.checksum"
    ApprovalDecision decision
    String notes "nullable"
    String reviewerId FK
    DateTime createdAt
  }
```

---

## 6. Media (assets)

Uploads, imported stock photos and everything the studio produces (rendered MP4s, captions, narration) are `Asset` rows.
`provider` tells them apart: `user-upload`, `openverse`, `ffmpeg`, `avs` (captions), `elevenlabs`.

```mermaid
erDiagram
  User ||--o{ Asset : owns
  Project |o--o{ Asset : groups
  Asset |o--o{ VideoScene : "shown in"
  Asset |o--o{ PublishJob : "custom thumbnail"
  ContentItem }o..o{ Asset : "mediaAssetIds (ordered, no FK)"

  Asset {
    String id PK
    String ownerId FK
    String projectId FK "nullable"
    AssetType type
    String storageKey UK "object storage key"
    String mimeType
    Int size "bytes"
    String checksum "sha256"
    Boolean confirmed "upload finished and allowed"
    ScanStatus scanStatus "ClamAV"
    String scanResult "nullable; never file contents"
    String provider "nullable; origin"
    String model "nullable"
    String prompt "nullable"
    String license "nullable"
    String sourceUrl "nullable"
    String_array tags
    Json generation "provenance, stock credit"
    DateTime createdAt
  }
```

---

## 7. Publishing

One `PublishJob` per destination, idempotent by `idempotencyKey`. It needs an approval of that exact revision and an explicit `confirm: true`. A `Channel` names one brand's accounts (at most one per platform); posting to a channel creates one job per ticked account.

```mermaid
erDiagram
  User ||--o{ SocialAccount : connects
  User ||--o{ Channel : names
  Channel |o--o{ SocialAccount : "groups (one per platform)"
  Video ||--o{ PublishJob : "published by"
  SocialAccount ||--o{ PublishJob : "posts to"
  Asset |o--o{ PublishJob : thumbnail
  PublishJob ||--o{ PublishLog : logs

  SocialAccount {
    String id PK
    String ownerId FK
    Platform platform "UK with remoteAccountId"
    String remoteAccountId
    String displayName
    String accessTokenEnc "AES-256-GCM, never logged"
    String refreshTokenEnc "nullable, encrypted"
    DateTime expiresAt "nullable"
    String_array scopes
    SocialAccountStatus status
    String channelId FK "nullable; UK with platform"
    DateTime createdAt
  }
  Channel {
    String id PK
    String ownerId FK
    String name "UK with ownerId"
    DateTime createdAt
    DateTime updatedAt
  }
  PublishJob {
    String id PK
    String videoId FK
    Int revision "approved revision"
    Platform platform
    String socialAccountId FK
    String idempotencyKey UK
    String title
    String description
    String_array hashtags
    String privacy
    DateTime scheduledAt "nullable"
    PublishStatus status
    String remoteId "nullable"
    String remoteUrl "nullable"
    String thumbnailAssetId FK "nullable"
    DateTime thumbnailSetAt "nullable"
    Int attempts
    String lastError "nullable"
    DateTime createdAt
    DateTime updatedAt
  }
  PublishLog {
    String id PK
    String publishJobId FK
    String event
    Json detail
    DateTime createdAt
  }
```

---

## 8. Jobs, usage and audit

`GenerationJob`, `UsageEvent` and `AuditEvent` point at other rows by type + id (polymorphic), so those links have no foreign key.

```mermaid
erDiagram
  User ||--o{ GenerationJob : runs
  User ||--o{ UsageEvent : incurs
  User ||--o{ AuditEvent : "is audited by"
  GenerationJob |o..o{ UsageEvent : "jobId (no FK)"
  Project |o..o{ UsageEvent : "projectId (no FK)"

  GenerationJob {
    String id PK
    String ownerId FK
    JobType type
    String entityType "e.g. ContentItem, Video"
    String entityId "polymorphic, no FK"
    JobStatus status
    Int progress "0-100"
    String message "nullable"
    Int attempts
    String provider "nullable"
    String model "nullable"
    String correlationId "trace / log correlation"
    String error "nullable"
    Float costUsd "nullable"
    DateTime createdAt
    DateTime updatedAt
  }
  UsageEvent {
    String id PK
    String ownerId FK
    String projectId "nullable, no FK"
    String jobId "nullable, no FK"
    String provider
    String model "nullable"
    String operation
    Float units
    String unitType
    Float costUsd
    Int latencyMs "nullable"
    Boolean success
    DateTime createdAt
  }
  AuditEvent {
    String id PK
    String ownerId FK
    String entityType
    String entityId "polymorphic, no FK"
    String action
    Json detail
    DateTime createdAt
  }
```

---

## 9. Optional motorcycle extension

Never required by the core flow (invariant 9).

```mermaid
erDiagram
  ContentItem ||--o| Motorcycle : "optional extension"
  Motorcycle ||--o{ MotorcycleSpecification : has
  MotorcycleSpecification }o..o| FactClaim : "claimId (no FK)"

  Motorcycle {
    String id PK
    String contentItemId FK,UK
    String make
    String model
    Int year "nullable"
    DateTime createdAt
  }
  MotorcycleSpecification {
    String id PK
    String motorcycleId FK "UK with key"
    String key
    String value
    String unit "nullable"
    String claimId "nullable, no FK"
  }
```

---

## 10. What a delete removes

Actual `ON DELETE` actions from the migrations. Optional relations without an explicit action are `SET NULL`.

| Deleting… | Cascades to (deleted) | Set to null | Restrict (delete refused while referenced) |
| --- | --- | --- | --- |
| `User` | Session, Project (→ everything below), AudienceProfile, ContentRuleSet, Asset, SocialAccount (→ PublishJob), Channel, ProviderCredential, GenerationJob, UsageEvent, AuditEvent, OAuthState, Approval (as reviewer) | `VerificationReview.reviewerId` | — (`Source` has no FK; the account-deletion worker deletes it by `ownerId` first) |
| `AudienceProfile` | — | `Project.audienceProfileId` | — |
| `Channel` | — | `SocialAccount.channelId` (accounts stay connected) | — |
| `Project` | ContentItem, Conversation, ProjectRuleOverride | `Asset.projectId` | — |
| `ContentItem` | ResearchReport, Script, Motorcycle | `Conversation.contentItemId` | — |
| `ResearchReport` | FactClaim → ClaimEvidence, VerificationReview | `ScriptVersion.researchReportId` | — |
| `Script` → `ScriptVersion` → `Video` | VideoScene, Approval, PublishJob → PublishLog | — | — |
| `Asset` | — | `VideoScene.assetId`, `PublishJob.thumbnailAssetId` | none in the database; the API refuses while a `VideoScene` uses it |
| `SocialAccount` | PublishJob → PublishLog | — | — (in normal use accounts are only revoked, which keeps history; rows go only with the user) |
| `Source` | ClaimEvidence | — | — |

> **Fixed 2026-12-05** (migration `20261205110000_account_deletion_cascades`): `Approval.reviewerId` and `PublishJob.socialAccountId`
> were `RESTRICT`, so deleting a user who had approved or published a video failed with `violates foreign key constraint
> "Approval_reviewerId_fkey"`. Both now cascade. Covered by `apps/video-worker/src/account-deletion.pg.test.ts`
> ("erases an account that approved, reviewed and published a video").

---

## 11. Enums

| Enum | Values |
| --- | --- |
| ContentType | FACTUAL, FICTIONAL, MIXED, OPINION, INSTRUCTIONAL |
| ContentCategory | PRODUCTS, ANIMALS_NATURE, CHILDRENS_EDUCATION, SCIENCE_TECHNOLOGY, HISTORY_CULTURE, ENTERTAINMENT_LIFESTYLE, FICTION_STORYTELLING, OTHER |
| RiskLevel | LOW, MEDIUM, HIGH |
| ProjectStatus | ACTIVE, ARCHIVED |
| ContentItemStatus | DRAFT → CLASSIFIED → RESEARCHING → VERIFYING → READY_FOR_SCRIPT → SCRIPTED → PRODUCING → IN_REVIEW → APPROVED → PUBLISHED |
| MessageRole | USER, ASSISTANT, SYSTEM |
| RuleScope | GLOBAL, PROJECT |
| ResearchStatus | PENDING, RUNNING, AWAITING_REVIEW, FINALIZED, FAILED |
| SourceType | PRIMARY, OFFICIAL_DOCUMENTATION, PEER_REVIEWED, INSTITUTION, NEWS, REFERENCE, BLOG, OTHER |
| ClaimType | FACTUAL, CREATIVE, OPINION, INSTRUCTIONAL |
| ClaimStatus | VERIFIED, PARTIALLY_VERIFIED, UNVERIFIED, CONTRADICTED, OUTDATED, NEEDS_HUMAN_REVIEW, NOT_APPLICABLE |
| EvidenceRelation | SUPPORTS, CONTRADICTS, CONTEXT |
| ReviewerType | HUMAN, SYSTEM |
| ReviewDecision | APPROVE, REJECT, REWORD, REMOVE |
| ScriptStatus | DRAFT, FINAL, SUPERSEDED |
| AssetType | IMAGE, AUDIO, VIDEO, SUBTITLE, THUMBNAIL |
| ScanStatus | NOT_SCANNED, PENDING, CLEAN, INFECTED, FAILED |
| SceneMode | AI_IMAGE, AI_ANIMATION, TEMPLATE_MOTION, USER_ASSET |
| RenderStatus | QUEUED, GENERATING_ASSETS, RENDERING, VALIDATING, READY, FAILED |
| ApprovalDecision | APPROVED, REJECTED |
| Platform | YOUTUBE, INSTAGRAM, TIKTOK |
| SocialAccountStatus | CONNECTED, EXPIRED, REVOKED |
| PublishStatus | PENDING, SCHEDULED, UPLOADING, PUBLISHED, FAILED, CANCELLED |
| JobType | CLASSIFY, RESEARCH, VERIFY, SCRIPT, RENDER, PUBLISH, IMPORT_ASSET |
| JobStatus | QUEUED, RUNNING, COMPLETED, FAILED, CANCELLED |
