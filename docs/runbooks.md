# Operations runbooks

## Deploy order

1. `deploy-api` runs `prisma migrate deploy` **before** rolling out the new API image. Migrations must be backwards-compatible with the previous API and worker versions (expand → migrate → contract).
2. Workers deploy independently on their own path filters. Queue payloads carry `schemaVersion`. A worker must accept the current and previous version before a producer starts emitting a new one.
3. Web deploys last; it only talks to `/api/v1`.

**Rollback:** redeploy the previous image tag (images are tagged by commit SHA). Never roll back a migration that dropped data; ship a forward fix instead.

## Self-hosted deployment (Docker Compose, free tools)

`deploy/compose.prod.yml` runs everything on one server, with Caddy terminating TLS. Two public names point at the server:

- `APP_DOMAIN`: the web app, which also proxies `/api/v1` to the API.
- `FILES_DOMAIN`: signed upload and download URLs, proxied to MinIO.

```bash
cp deploy/.env.prod.example deploy/.env.prod   # fill in; gitignored, read at runtime, never baked into images
docker compose -f deploy/compose.prod.yml --env-file deploy/.env.prod up -d --build
```

What it sets up:

- **TLS:** with `CADDY_TLS` set to an email, Caddy gets and renews Let's Encrypt certificates (`internal` uses Caddy's local CA, for testing). HTTP redirects to HTTPS. Responses carry HSTS, `nosniff` and `X-Frame-Options: DENY`; `Server` and `X-Powered-By` are removed.
- **Private networking:** only Caddy publishes ports.
  - Postgres, Redis and MinIO sit on an internal network with no internet route and no host ports.
  - Web reaches the API on another internal network.
  - The API and workers also join an egress network for provider calls.
  - Redis requires a password; MinIO's console is off and its bucket is private.
- **Order:** the one-shot `migrate` service (`packages/database/Dockerfile`) runs `prisma migrate deploy` and then the idempotent seed. The API and workers start only after it exits successfully. In production the seed refuses a missing `ADMIN_EMAIL` or an `ADMIN_PASSWORD` shorter than 12 characters.
- **Hardening:** app containers run as non-root with a read-only root filesystem (writable tmpfs only for `/tmp`), `no-new-privileges` and every Linux capability dropped.
- **Media URLs:** the API signs browser-facing URLs for `S3_PUBLIC_ENDPOINT` and reads objects on the private endpoint. The publishing worker fetches renders on the private endpoint (`internalDownloadUrl`). MinIO accepts browser uploads only from the app origin (CORS).
- **Client IPs:** the API runs with `TRUST_PROXY_HOPS=2` (Caddy, then Next). Caddy discards any `X-Forwarded-For` a client sends, so rate limits apply per real client and can't be dodged by spoofing the header.
- **Metrics:** `/api/v1/ops/metrics` returns 404 on the public site. Scrape `api:4000` from inside the network.

**Backups:** run the restore drill (below) against this stack, with `docker exec` into the `postgres` service for `pg_dump`/`pg_restore`.

**Managed services instead:** remove `postgres`, `redis` or `minio` from the file and point `DATABASE_URL`, `REDIS_URL` or `S3_*` at the managed service.

**Updating:** `git pull` and run the same `up -d --build`. Migrations run first, and they must stay backwards-compatible (see "Deploy order").

**Smoke test (CI and local):** `pnpm selfhost:smoke` builds every image, starts this compose file as a separate project (`avs-smoke`, so it never touches a real `avs-prod` stack) with throwaway secrets on ports 8080/8443, and runs `deploy/smoke/verify.sh`. That checks: every container healthy and migrate exited 0, only Caddy publishes ports, `data`/`app` networks internal, TLS with Caddy's CA, HTTP→HTTPS redirect, HSTS/nosniff/frame headers (each sent once), no `Server` header, `/ops/metrics` 404 publicly but reachable inside, owner login with Secure + HttpOnly cookies, signed upload on the files host, CORS limited to the app origin, tampered signature 403, download returns the same bytes, bucket not public, and rate limits per real client (a spoofed `X-Forwarded-For` is ignored; another client keeps its own budget). It then removes the stack and its volumes. `KEEP=1` leaves the stack up for a look around; `SKIP_BUILD=1` reuses built images. The `Self-host smoke` workflow runs it on PRs that touch apps, packages or `deploy/`. To check an existing deployment, run `COMPOSE_PROJECT_NAME=<project> bash deploy/smoke/verify.sh <env-file>`. It creates one project and one asset in the owner's account, and uses up the login rate limit for the machine it runs from.

The default MinIO image (`bitnamilegacy/minio`) no longer receives updates. For a long-lived install, prefer a managed S3 or another maintained S3-compatible image (`MINIO_IMAGE`).

## Production environment checklist

- Managed PostgreSQL (PITR enabled), managed Redis (`noeviction`, persistence on), S3 bucket with public access blocked
- Services on a private network; only web (and the OAuth callback through web) is public, behind TLS
- Secrets in the platform's secret manager: `JWT_*`, `ENCRYPTION_KEY`, provider keys and OAuth clients. Never put them in `.env` files baked into images
- `NODE_ENV=production`: the config loader refuses default secrets and an empty `ENCRYPTION_KEY`

## Encryption key rotation

Ciphertexts are prefixed with a key id (`v1:k1:…`).

1. Add the new key as `k2` and deploy readers that know both keys.
2. Switch writers to `k2`.
3. Re-encrypt `SocialAccount` and `ProviderCredential` rows with a one-off script.
4. Remove `k1`.

## Metrics (Prometheus)

Set `METRICS_TOKEN` (24+ characters in production) to enable `GET /api/v1/ops/metrics`; without it the endpoint returns 404. The API is the only scrape target: queue depth comes from Redis, and job, provider, render and publish figures are aggregated from Postgres (cached 15 s; each source times out after 5 s and shows up as `avs_metrics_collector_errors` instead of failing the scrape).

```yaml
scrape_configs:
  - job_name: avs-api
    metrics_path: /api/v1/ops/metrics
    scrape_interval: 30s
    authorization: { type: Bearer, credentials_file: /etc/prometheus/avs-metrics-token }
    static_configs: [{ targets: ['api.internal:4000'] }]
```

| Metric | Type | Labels |
| --- | --- | --- |
| `avs_http_requests_total`, `avs_http_request_duration_seconds` | counter, histogram | method, route (template), status |
| `avs_queue_jobs` | gauge | queue, state (`failed` = dead letters) |
| `avs_jobs`, `avs_job_duration_seconds_sum` / `_count` | gauge | type, status |
| `avs_provider_calls_total`, `avs_provider_latency_seconds_total`, `avs_provider_cost_usd_total` | counter | provider, operation, success |
| `avs_videos` | gauge | render_status |
| `avs_publish_jobs` | gauge | platform, status |
| `avs_metrics_collector_errors` | gauge | collector |

Suggested alerts:

- `sum(avs_queue_jobs{state="waiting"}) > 50` for 15 m: workers are behind or down.
- `increase(avs_queue_jobs{state="failed"}[1h]) > 0`: new dead letters; inspect `/ops/dead-letters`.
- `sum(rate(avs_http_requests_total{status=~"5.."}[5m])) / sum(rate(avs_http_requests_total[5m])) > 0.02`: API error rate.
- `increase(avs_provider_calls_total{success="false"}[30m]) > 5`: a provider is failing; see "Provider outage behaviour" below.
- `max(avs_metrics_collector_errors) > 0` for 10 m: Redis or Postgres unreachable from the API.

## Traces (OpenTelemetry)

Every app (API and the four workers) exports OTLP/HTTP traces when `OTEL_EXPORTER_OTLP_ENDPOINT` is set; unset means no SDK and no overhead. Service names are `avs-api`, `avs-content-worker`, `avs-verification-worker`, `avs-video-worker` and `avs-publishing-worker` (override with `OTEL_SERVICE_NAME`).

- **What is traced:** incoming HTTP requests, Nest handlers, outgoing `fetch` calls to OpenAI, ElevenLabs and Google, Prisma queries, Redis commands, and every queue hop.
- **Queue hops:** the API's `<queue> publish` span puts `traceparent` in the job payload. That field is optional, so payloads stay `schemaVersion: 1`. The worker's `<queue> process <job>` span continues the same trace and carries `avs.correlation_id`, `avs.generation_job_id` and the attempt number.
- **Logs:** log lines written inside a span include `trace_id` and `span_id`, so you can jump from a log line to its trace.
- **Privacy:** query strings are stripped from URL attributes (OAuth `code`, signed S3 URLs), credential-like attributes are redacted, Redis spans record only the command name (never job payloads), and SQL is recorded with placeholders, not values. Health, readiness and metrics requests are not traced.
- **Sampling:** use the standard variables, e.g. `OTEL_TRACES_SAMPLER=parentbased_traceidratio` with `OTEL_TRACES_SAMPLER_ARG=0.1` in production. A worker follows the API's sampling decision because the context travels in the payload.
- **Local viewer:** run `docker compose --profile tracing up -d jaeger`, set `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318` (`http://jaeger:4318` inside the `app` profile), then open http://localhost:16686.

## Sessions and JWT secrets

Sessions live in the `Session` table. Refresh tokens are single-use and stored only as an HMAC keyed with `JWT_REFRESH_SECRET`.

- **Sign one user out everywhere:** `UPDATE "Session" SET "revokedAt" = now(), "revokedReason" = 'admin' WHERE "userId" = '<id>' AND "revokedAt" IS NULL;` Access tokens stop working on their next request.
- **Suspected token theft:** look for `revokedReason = 'reuse'` rows and the `refresh token reuse` warning in API logs. The session is already revoked; ask the user to sign in again and change their password.
- **Rotating `JWT_REFRESH_SECRET`** invalidates every refresh token (everyone signs in again within 15 minutes). Rotating `JWT_ACCESS_SECRET` ends all access tokens immediately; refresh tokens still work.
- Expired and long-revoked sessions are purged for a user each time they sign in.

## Integration tests (live Postgres)

Files named `*.pg.test.ts` run against a real database only when `TEST_DATABASE_URL` is set; otherwise they skip. Use a disposable database, never the dev or production one: the tests create and delete their own users.

```bash
docker exec ai-video-studio-postgres-1 createdb -U postgres universal_video_test
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/universal_video_test pnpm --filter @avs/database migrate:deploy
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/universal_video_test pnpm test
```

CI sets `TEST_DATABASE_URL` to its throwaway Postgres service.

## End-to-end test (live stack)

`pnpm e2e` (package `apps/e2e`) drives the whole product over HTTP against a running stack:

- A factual prompt is blocked by the verification gate.
- A story prompt is refused until the safety check is set.
- Then: script → real FFmpeg render → the downloaded MP4 matches the revision checksum.
- Approving a wrong revision is refused; approving the right one binds to the checksum.
- OAuth connect (PKCE), publish without `confirm` refused, publish twice → one job.
- The platform receives exactly the approved bytes, once.
- An edited re-render carries no approval and cannot be published.

`factual.e2e.ts` (also in `pnpm e2e`) proves the verified factual path, adding evidence the way a person does in the Research tab:

- Research with no search provider invents no sources; every factual claim starts `UNVERIFIED` and the gate blocks scripts.
- Contradicting evidence → `CONTRADICTED`; one credible supporting source verifies a low-risk claim.
- Supporting and contradicting evidence together → `NEEDS_HUMAN_REVIEW`. A review needs a rationale, is audited, and automated re-verification does not override it.
- Scripts are refused until the report is finalized. After finalizing, claim edits and new evidence are refused (immutable snapshot).
- The script references the finalized report and only its claims; it renders to a checksummed revision.
- Children's content stays `PARTIALLY_VERIFIED` with one publisher until a second independent one is added. A time-sensitive claim with only an old source is `OUTDATED` until a recent one is added.

Publishing uses the real YouTube adapter against a fake Google that the test starts on `127.0.0.1:4599`. The fake checks PKCE, the client secret and bearer tokens. Point the adapter at it with `YOUTUBE_FAKE_BASE_URL`, which only accepts loopback URLs and is refused when `NODE_ENV=production`. The text provider is the mock and there is no search provider, which is why the publish path uses fiction and the factual path adds evidence by hand.

Start the stack with these extra settings, then run the test as a local test user:

```bash
# the root .env is loaded automatically (real env vars win)
export GOOGLE_CLIENT_ID=e2e-client GOOGLE_CLIENT_SECRET=e2e-secret YOUTUBE_FAKE_BASE_URL=http://127.0.0.1:4599
export FFMPEG_PATH=/path/to/ffmpeg   # FFmpeg with Noto fonts; the worker image has both
pnpm dev
E2E_EMAIL=… E2E_PASSWORD=… pnpm e2e
```

Without a host FFmpeg, `FFMPEG_PATH` can be a wrapper script that runs FFmpeg in Docker. The wrapper must mount `TEMP_STORAGE_PATH` at the same path inside the container. The test archives its project and disconnects the fake account when it finishes.

## Backups and restore drill (monthly)

`@avs/ops` automates backups and the drill. Build it first with `pnpm --filter @avs/ops build`.

| Command | Does |
| --- | --- |
| `node apps/ops/dist/main.js backup` | `pg_dump` (custom format) plus every object in `S3_BUCKET`, into `BACKUP_DIR/<timestamp>/` with a `manifest.json` (key, size, sha256) |
| `node apps/ops/dist/main.js restore <dir>` | recreates the scratch database and bucket and restores into them; a backup copy that no longer matches its manifest is refused |
| `node apps/ops/dist/main.js verify` | checks the scratch copy (see below) and exits 1 on any problem |
| `pnpm ops:drill` | backup, restore and verify, timed, then drops the scratch copy (`KEEP_SCRATCH=true` keeps it) |

Settings: `DATABASE_URL`, `S3_*` (source), `RESTORE_DATABASE_URL` (scratch), `RESTORE_S3_BUCKET` (default `<S3_BUCKET>-restore-drill`), `BACKUP_DIR` (default `./backups`, gitignored), `PG_DUMP_CMD` / `PG_RESTORE_CMD` (default `pg_dump` / `pg_restore`; use the server's major version), `RESTORE_ADMIN_DATABASE_URL` (a role allowed to drop and create the scratch database; defaults to `DATABASE_URL`) and `VERIFY_ASSET_SAMPLE` (200).

**Safety:** the scratch database and bucket names must contain `restore`, `drill` or `scratch` and must differ from the source, or the tool refuses to run. The database password goes in `PGPASSWORD`, never on the command line. Object keys that could escape the backup folder are rejected.

**Verify checks:**
- every migration in the repo is applied,
- every approved video's object exists and matches the checksum its approval is bound to,
- a random sample of confirmed assets match their checksums.

It also reports row counts.

**Locally**, Postgres runs in Docker:

```bash
# the root .env is loaded automatically (real env vars win)
RESTORE_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/universal_video_restore_drill \
PG_DUMP_CMD="docker exec -i -e PGPASSWORD ai-video-studio-postgres-1 pg_dump" \
PG_RESTORE_CMD="docker exec -i -e PGPASSWORD ai-video-studio-postgres-1 pg_restore" \
pnpm ops:drill
```

**Monthly:** run the drill against a fresh production backup in an isolated environment. Record `seconds.restoreToVerified` from the output against the restore-time target, and keep the JSON summary with the incident records. If the drill fails, treat it as an incident: a backup you cannot restore is not a backup.

The tool covers Postgres and object storage. Redis holds only queues and rate-limit counters, which rebuild themselves, so it is not backed up.

## Incidents

| Symptom | Likely cause | Action |
| --- | --- | --- |
| Jobs stuck in `QUEUED` | Worker down or Redis unreachable | Check `/api/v1/ops/queues` and worker logs; restart the worker. Jobs are durable |
| Many `FAILED` jobs for one provider | Provider outage or quota | Check usage by provider (`/api/v1/usage`); pause by scaling that worker to 0; retry from dead letters once it recovers |
| Publish job `FAILED`, then retried | Platform API error | Retry is safe: the worker reconciles by idempotency key before re-uploading |
| `Social account needs to be reconnected` | Refresh token revoked or expired | User reconnects under Integrations |
| Render `FAILED` with validation issues | Bad asset or duration mismatch | Look at `video.validation`; fix the scene and render a new revision |
| `/ready` reports `database: false` | DB failover or credentials | Check the managed DB status; the API keeps returning 5xx until it's healthy again |

## Provider outage behaviour

- **Text AI:** classify, research and script jobs fail with backoff (3 attempts), then go to dead letters. Nothing downstream proceeds without them.
  - A failed or cancelled research attempt marks its report `FAILED` with the reason, shown in the Research tab, and moves the item back to `CLASSIFIED`. A retry sets it `RUNNING` again and reuses the claims the earlier attempt stored rather than duplicating them. Reports never stay `RUNNING` after their job stops.
- **Voice:** rendering fails rather than shipping a silent video when a voice is configured. Already-generated narration is reused on retry.
- **Search:** no sources means claims stay `UNVERIFIED`. The gate blocks, so no factual content goes out unverified.
  - Wikipedia search (`SEARCH_PROVIDER=wikipedia`, on by default once `WIKIPEDIA_USER_AGENT` is set) is free and keyless.
  - Wikimedia throttles API clients that send no contact, so set `WIKIPEDIA_USER_AGENT` to an app name plus a contact URL or email. Requests from each worker are spaced at least 1 s apart.
  - A 429 fails the research job with the `Retry-After` value and the fix; the job's backoff retries it. Don't raise concurrency or rotate user agents to get around a rate limit.
  - Sources are revision permalinks, so evidence stays pinned to the text that was judged. Wikipedia counts as one publisher, so claims that need two independent publishers still need another source.
- **Stock images (Openverse):** search fails with 502 (or 429 with a retry hint) and nothing else is affected; imported images are already in the library.
  - Free and keyless. Anonymous clients get a small budget, so the API limits stock searches to 20 per minute per client and pages to 20 results.
  - Only CC0, Public Domain Mark, CC BY and CC BY-SA works are offered or imported (no NC/ND), and mature results are excluded. Each import stores the creator, licence, source link and credit line in the asset's provenance.
  - Imports are jobs (`IMPORT_ASSET`, video queue). The worker looks the work up by id and downloads the URL Openverse returns, never one from the browser, through the shared SSRF-safe fetch (`@avs/net`, also used for research pages): https only, every resolved address must be public (checked at connect time and on each redirect), 25 MB cap, 30 s deadline. It then checks magic bytes (JPEG/PNG/WebP only). A permanent failure (gone, licence no longer allowed, unsafe URL, too large) fails at once without retries.
  - CC BY / BY-SA images used in a revision's scenes or as its thumbnail are credited in the publish description automatically (the publish form shows the lines first). If the credits don't fit the platform limit, publishing is refused rather than cut.
  - `STOCK_IMAGE_PROVIDER=none` hides stock search.
- **Social platforms:** destinations are independent; one failing doesn't block the others.

## Malware scanning (ClamAV, optional)

Off by default (`MALWARE_SCAN=off`). To turn it on:

- **Dev:** `docker compose --profile scan up -d clamav`, then start the apps with `MALWARE_SCAN=clamav` (`CLAMAV_HOST=localhost`).
- **Self-hosted:** add `--profile scan` and set `MALWARE_SCAN=clamav` in the env file. Apps reach `clamav:3310` on the `data` network; ClamAV also joins `egress` so freshclam can update signatures.
- ClamAV is free (GPL), needs about 1.5 GB of RAM, and downloads its signatures on first start (1–2 min). The image is `clamav/clamav-debian` because the Alpine image has no arm64 build. Its stream limit is raised to 520 MB to cover the 500 MB upload limit.

How it works:

- After the browser upload, `POST /assets/confirm` records the checksum and sets `scanStatus=PENDING`. The asset stays `confirmed=false`, so it can't be previewed, attached to a scene or used as a thumbnail.
- An `asset-scan` job on the maintenance queue streams the object to clamd (INSTREAM, `@avs/net`) without buffering it.
  - Clean → `CLEAN` and usable.
  - Signature found → the object is deleted, the row is marked `INFECTED` with the signature name, and a `malware_detected` audit event is written. File contents are never logged.
  - Scanner refused (size limit, error) → `FAILED`.
- **Fails closed.** If clamd is unreachable the job retries with backoff (6 attempts, from 10 s). The asset stays unusable meanwhile and becomes `FAILED` after the last attempt; the owner can upload it again. If the queue itself is down, confirm returns 503 and can be retried.
- Stock imports are scanned in memory before anything is stored; a flagged image is not imported.
- The Media Library shows `SCANNING`, `BLOCKED: MALWARE` or `SCAN FAILED` (`GET /assets?include=scanning`). Every other list only returns usable assets. Retention removes rows that were never confirmed after 24 h.
- Assets uploaded while scanning was off stay `NOT_SCANNED` and usable.

Verified locally with ClamAV 1.4:

- A PNG came out `CLEAN`.
- The EICAR test file uploaded as a PNG was marked `INFECTED`, its object deleted, the deletion audited, and its signed URL returned 404.
- With clamd stopped, a new upload stayed `PENDING` and unusable, then turned `CLEAN` on retry once clamd was back.

## Data retention

A sweep runs on the `maintenance` queue (video worker) every `RETENTION_SWEEP_INTERVAL_HOURS` (default 6). It is **off by default**: with `RETENTION_ENABLED=false` it only logs what it would delete ("retention dry run"). Review a few dry-run reports, then set `RETENTION_ENABLED=true`.

| Data | Removed when | How |
| --- | --- | --- |
| Uploads never confirmed | older than `RETENTION_UNCONFIRMED_UPLOAD_HOURS` (24) and not used by a scene | row, then object |
| Media of unapproved render revisions | older than `RETENTION_UNAPPROVED_RENDER_DAYS` (90), **not** the latest revision of its script version, never approved, never published | object removed; row kept with `mediaPurgedAt` (it can no longer be approved or downloaded) |
| OAuth states | 1 day after expiry | rows |
| Sessions | 30 days after revocation or expiry | rows |
| Provider usage events | older than `RETENTION_USAGE_EVENT_DAYS` (400, minimum 90; the cost dashboard reads 30 days) | rows. `avs_provider_*` counters drop accordingly; Prometheus treats that as a counter reset |
| Render temp dirs (`render-*` in `TEMP_STORAGE_PATH`) | untouched for `RETENTION_TEMP_DIR_HOURS` (24), e.g. after a crash | directory |

Kept: approved or published revisions, confirmed assets, audit events. Deleting an asset in the media library removes its stored file immediately.

Each run handles at most 200 uploads and 200 renders; the rest go in the next run. Rows are changed before objects are deleted, so a storage failure leaves an orphaned object (logged as `orphaned object <key>`) rather than a row pointing at nothing. Remove those keys by hand if they appear.

## Account deletion

Settings → Delete account (`DELETE /api/v1/users/me`) needs the current password and the typed phrase `DELETE MY ACCOUNT`. It is rate-limited to 5 requests per 15 minutes. The API then:

1. sets `User.deletionRequestedAt`, which blocks login immediately (the response is the usual "Invalid credentials"),
2. revokes every session (`revokedReason = account_deleted`), clears the cookies, and
3. queues `account-deletion` on the `maintenance` queue (job id `account-deletion-<userId>`, ids only), answering 202.

The video worker erases objects under `<userId>/` in storage, then the owner's `Source` rows, then the `User` row. That delete cascades to everything else the account owns: projects, content, claims, videos, approvals, publish jobs, encrypted social tokens, provider keys, sessions, audit and usage events. A second storage sweep catches files written by a render that was still running. Every step can safely run twice, and the job retries 5 times with backoff. It runs whatever `RETENTION_ENABLED` is set to, and it never acts on a user without `deletionRequestedAt`.

If the job fails for good, it stays in the queue's failed set (`avs_queue_jobs{queue="maintenance",state="failed"}`). Fix the cause (usually storage) and retry it from the queue. While the user row exists the job can always be re-run.

Not covered: videos already published to YouTube and other platforms stay there, and the platform grant is not revoked on the provider's side. Tell the user to remove the app under their Google account permissions.

