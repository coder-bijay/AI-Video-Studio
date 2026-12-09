# Runbooks: incidents, provider outages and recovery

Operational procedures (P14-QA-05). Infrastructure, deploys, backups and key rotation are in
[infrastructure/README.md](../infrastructure/README.md).

## Where to look first

1. **Operations page** (`/operations`): queue depth, failed attempts per queue, job durations
   (avg/p95), render and publishing success rates, and **dead letters** with Retry/Remove.
2. **Dashboard and the notification bell**: failed jobs, failed posts, accounts that need reconnecting.
3. **Health**: `GET /api/v1/health/ready` (database, Redis, storage) and each worker's `/health/ready`.
4. **Logs**: JSON (pino), one line per event. Every request and job carries a `correlationId` that
   follows the work from API to queue to worker. Secrets are redacted by the logger.

## Severity

| Level | Meaning                                                                          | Response                    |
| ----- | -------------------------------------------------------------------------------- | --------------------------- |
| SEV1  | Sign-in or the API is down, data loss, a secret exposed, a wrong video published | now; all hands; status note |
| SEV2  | One pipeline stage down for everyone (renders, publishing, research)             | within 1 hour               |
| SEV3  | Degraded: slow queues, one provider failing, single-user issue                   | next working day            |

### Incident checklist

1. **Acknowledge** and name one incident lead.
2. **Stabilise** before fixing: roll back the last deploy of the affected service (see
   [Rollback](../infrastructure/README.md#rollback)), or scale the worker to 0 to stop a harmful
   loop. Jobs wait safely in Redis while a worker is stopped.
3. **Communicate**: what is affected, what users should do (usually "wait, nothing is lost").
4. **Fix and recover** with the sections below, then **retry dead letters** from Operations.
5. **Review** within 5 working days: timeline, root cause, a test that would have caught it.

## How the system behaves when something fails

Every queued job retries **3 times with exponential backoff** (5 s, 10 s, 20 s). After the last
attempt, or straight away for errors that cannot succeed (invalid input, refused content), the job
moves to its queue's **dead-letter queue**. Its record (generation job or publish job) is marked
**failed** with a plain message, so nothing stays "queued" forever. Nothing is published, approved
or overwritten automatically on failure: versions are immutable and approval belongs to one exact
revision.

| Dependency down                     | What users see                                                                                | Data at risk                                            | Recovery                                                                                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **OpenAI** (understanding, scripts) | "Understanding/script failed" after retries                                                   | none                                                    | Wait for status page → retry from the chat or script studio, or retry dead letters. To switch model: `OPENAI_MODEL`, redeploy content-worker |
| **Research search** (Wikipedia API) | Report completes with gaps: "Only 0 usable sources"                                           | none                                                    | The **verification gate stays closed** (by design, never bypassed). Re-run research later; add extra queries                                 |
| Individual research sites           | Those sources show `INACCESSIBLE` with the reason                                             | none                                                    | Normal; the plan's minimum-sources rule decides if the report is enough                                                                      |
| **ElevenLabs** (voice)              | Media job fails; scenes keep their previous assets                                            | none                                                    | Retry media generation; finished assets are cached by `generationKey` and not paid for twice                                                 |
| **Image provider**                  | Same as voice; users can upload their own images instead                                      | none                                                    | Retry, or select an uploaded asset per scene                                                                                                 |
| **Motion provider** (AI animation)  | AI_ANIMATION/HYBRID renders fail                                                              | none                                                    | Render in TEMPLATE mode (FFmpeg only, no provider), or retry later                                                                           |
| **YouTube / Instagram / TikTok**    | Publish job retries, then **Failed** with the platform's reason; account may show "Reconnect" | none                                                    | Retry from Publishing history (same approved file, same metadata, **no duplicate post**: uploads are reconciled first)                       |
| Platform token revoked or expired   | Account status **Expired/Revoked**, bell notification                                         | none                                                    | User reconnects the account, then retries the failed post                                                                                    |
| **Object storage**                  | Uploads, previews and renders fail; `/health/ready` reports `storage: down`                   | none                                                    | Restore the store; retry. Signed URLs simply expire                                                                                          |
| **Redis**                           | API returns 503 on actions that enqueue; workers stop picking up jobs                         | queued jobs only if Redis lost data without persistence | Restore Redis (AOF on). Then see [Lost queue](#lost-queue-redis-data-lost)                                                                   |
| **PostgreSQL**                      | Everything fails; `/health/ready` 503                                                         | none with PITR                                          | Fail over or restore (below)                                                                                                                 |

### Scheduled posts during an outage

A scheduled post is a delayed queue job. If the publishing worker or the platform is down at the
scheduled time, the post runs as soon as the worker is back. The job **re-checks approval,
revision, checksum and account** at run time, so a post whose approval was revoked in the meantime
is refused, not published.

## Procedures

### Retry failed work after an outage

1. Confirm the dependency is healthy (status page, or `/health/ready`).
2. Operations → **Dead letters** → **Retry** on each entry, oldest first. A retry is refused unless
   its record is still failed, so a double click or a job already fixed by hand is safe.
3. Publishing dead letters are retried from **Publishing history**, where the retry reconciles any
   upload that may already have reached the platform.

### Stuck queue (depth grows, nothing completes)

1. Operations → queues: is the worker reporting? Check the worker's `/health/ready`.
2. Worker logs: a crash loop at start is usually configuration (the error names the variable).
3. Restart the worker. Jobs are not lost: a job that was in progress becomes stalled and is retried.
4. If one job crashes the worker every time, remove it from Operations → Dead letters after it lands
   there, or scale to 0, fix, and redeploy.

### Lost queue (Redis data lost)

Records in PostgreSQL are the source of truth. Jobs whose records are still `QUEUED` or `RUNNING`
but are no longer in Redis are re-sent by the user's own action (Retry on the job, regenerate,
re-render, retry publish). Scheduled posts must be re-scheduled: list them with Publishing history →
status **Scheduled**.

### Database restore

1. **Prefer point-in-time recovery** to just before the incident, into a **new** instance.
2. Otherwise restore the latest dump:
   ```bash
   createdb uvs_restore
   TARGET_DATABASE_URL=postgresql://.../uvs_restore infrastructure/scripts/restore-db.sh /backups/uvs-<stamp>.dump
   ```
3. Run `pnpm db:deploy` against it (no-op if the schema is current).
4. Point `DATABASE_URL` of every service at it and redeploy (API first).
5. Run `pnpm smoke` (with `SMOKE_SKIP_PUBLISH=1` in production).
6. Objects created after the backup may exist in storage without rows. Harmless; they are not
   reachable. Rows pointing at missing objects show a failed preview; regenerate them.

### A secret is exposed

1. Rotate it now ([Key rotation](../infrastructure/README.md#key-rotation)); revoke the old value at the
   provider.
2. JWT secrets: rotating signs everyone out (intended).
3. `ENCRYPTION_KEY` leaked **together with** the database: also ask users to disconnect and reconnect
   social accounts, which revokes the old tokens at the platform.
4. Remove the secret from git history if it was committed, and confirm gitleaks is green.

### A wrong or unwanted video was published

1. Delete the post on the platform (the history row links to it).
2. Reject the revision in Review: every scheduled or queued post of it is cancelled.
3. Investigate: each publish job records the revision, checksum, approval and who confirmed it.

### Abuse or runaway cost

Operations → Usage shows cost per day, project and provider. To stop spend now, scale the
content-worker and video-worker to 0 (jobs wait), or remove the provider key (jobs fail cleanly
with a message). Each worker's concurrency setting caps parallel spend.

## Security test map

| Concern                                                      | Tests                                                                                             |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Every route authenticated, owner-scoped                      | `apps/api/test/security-sweep.e2e-spec.ts` (all routes, automatically), `owner-scope.e2e-spec.ts` |
| Sessions, refresh rotation and reuse, CSRF, login rate limit | `auth.e2e-spec.ts`, `session.e2e-spec.ts`                                                         |
| Uploads: type sniffing, size, checksum, signed URLs          | `assets.e2e-spec.ts`, `packages/storage/src/index.test.ts`                                        |
| SSRF on research fetches                                     | `packages/research-core/src/net/net.test.ts`                                                      |
| Prompt injection (pages, attachments, prompts)               | `packages/ai-core/src/understanding/understand.test.ts`, content-worker script tests              |
| Verification gate cannot be bypassed                         | `verification.e2e-spec.ts`, `scripts.e2e-spec.ts`, `pnpm smoke`                                   |
| Approval tied to exact revision and checksum                 | `approvals.e2e-spec.ts`, publishing-worker `publish.test.ts`                                      |
| OAuth state, PKCE, tokens encrypted, key rotation            | `social.e2e-spec.ts`, `packages/publishing-core` tests                                            |
| Retention and cleanup                                        | `retention.e2e-spec.ts`, `packages/storage/src/temp.test.ts`                                      |
| Backups restore                                              | `infrastructure/scripts/test-restore.sh`                                                          |
