# Infrastructure and production operations

How the platform is built, deployed, secured, backed up and recovered (Phase 14, PRD §15, §16, §18).
For incidents and outages see [docs/RUNBOOKS.md](../docs/RUNBOOKS.md).

## Contents

| Path                                   | What it is                                                                          |
| -------------------------------------- | ----------------------------------------------------------------------------------- |
| `docker/node-service.Dockerfile`       | api, content-worker, verification-worker, publishing-worker (`--build-arg APP=...`) |
| `docker/video-worker.Dockerfile`       | video-worker (adds FFmpeg and fonts)                                                |
| `docker/web.Dockerfile`                | Next.js standalone server                                                           |
| `docker/migrate.Dockerfile`            | one-shot `prisma migrate deploy`                                                    |
| `postgres/init-test-db.sql`            | creates the test databases in local Docker Postgres                                 |
| `scripts/backup-db.sh`                 | compressed `pg_dump` with checksum and age-based pruning                            |
| `scripts/restore-db.sh`                | checksum-verified restore that refuses to overwrite a non-empty database            |
| `scripts/test-restore.sh`              | backup → restore into a scratch database → compare every table's row count          |
| `scripts/smoke-e2e.mjs` (`pnpm smoke`) | prompt → verification gate → script → media → render → approval → publish           |
| `../.github/workflows/deploy-*.yml`    | one deploy workflow per service                                                     |
| `../.github/workflows/security.yml`    | dependency audit, secret scan, filesystem/IaC scan                                  |

## Services

| Service             | Image                 | Port | Health                                                 | Scales by                       |
| ------------------- | --------------------- | ---- | ------------------------------------------------------ | ------------------------------- |
| web                 | `web`                 | 3000 | `GET /api/health`                                      | replicas                        |
| api                 | `api`                 | 4000 | `GET /api/v1/health` (live), `/health/ready`           | replicas                        |
| content-worker      | `content-worker`      | 4101 | `GET /health` (live), `/health/ready` (worker running) | `CONTENT_WORKER_CONCURRENCY`    |
| verification-worker | `verification-worker` | 4102 | same                                                   | replicas                        |
| video-worker        | `video-worker`        | 4103 | same                                                   | `VIDEO_WORKER_CONCURRENCY`, CPU |
| publishing-worker   | `publishing-worker`   | 4104 | same                                                   | `PUBLISH_WORKER_CONCURRENCY`    |

`/health/ready` on the API checks PostgreSQL, Redis and object storage; use it as the readiness probe
and `/health` as the liveness probe, so a database blip takes replicas out of rotation without
restarting them. Workers stop taking jobs on SIGTERM and finish the one in hand (BullMQ graceful
close); give them a termination grace period longer than the longest render (10 minutes is safe).

All images run as the unprivileged `node` user. Only web and api need ingress; workers need none.

## Deploying (AC-14.1)

Each service has its own workflow, `deploy-<service>.yml`. A push to `main` runs only the workflows
whose paths changed: `apps/<service>/**`, shared `packages/**`, `prisma/**` (not web), the service's
Dockerfile or the lockfile. Each run calls `_deploy-service.yml`, which:

1. builds the image for the commit, tagged `sha-<12 chars>`;
2. scans it with Trivy and **fails on fixable HIGH/CRITICAL** vulnerabilities;
3. pushes it to `ghcr.io/<owner>/<repo>/<service>`;
4. API only: applies Prisma migrations (see below);
5. calls the platform's deploy hook (`DEPLOY_WEBHOOK_URL_<SERVICE>`) with
   `{service, image, environment}` and a bearer token (`DEPLOY_WEBHOOK_TOKEN`);
6. polls the health URL (`API_HEALTHCHECK_URL` / `WEB_HEALTHCHECK_URL`) for up to 5 minutes.

The live setup is Vercel (web) plus Render (`render.yaml`: one free all-in-one backend); see
`docs/deploy-vercel-render.md`. `deploy/render/render.paid.yaml` runs separate workers on paid plans.

The hook is deliberately generic: Render, Fly.io, Railway, a Kubernetes operator or a small script
on a VM all accept "deploy this image". Without a hook configured the image is still built, scanned
and pushed, and the run says so. Deploys of one service never overlap (`concurrency` per service
and environment); different services deploy in parallel.

GitHub **environments** (`production`, `staging`) hold the secrets and can require a reviewer
before the deploy and migration jobs run.

### Rollback

Run the service's deploy workflow by hand (**Actions → Deploy api → Run workflow**) with
`image_tag` set to the previous tag (each run's summary prints the tag it deployed). The build is
skipped and that exact image goes out again. Rollbacks never run migrations.

### Migrations

Migrations run once, from the API workflow, **before** the new API is deployed. If neither
`DATABASE_URL` nor the API deploy hook is set, the workflow only publishes images and skips this
step with a warning (the Render all-in-one service applies migrations at start-up). A deploy hook
without `DATABASE_URL` fails the run, so new code never goes out against an old schema. Workers deploy
independently, so every migration must be **expand-only** (backwards compatible with the code
already running):

1. **Expand**: add nullable columns, new tables, new indexes (`CREATE INDEX CONCURRENTLY` for big
   tables). Deploy the API and workers that use them.
2. **Migrate data** in the code or a one-off script, idempotently.
3. **Contract** in a later release, once nothing reads the old shape: drop columns, add `NOT NULL`.

Never rename a column in one step. Because each migration only adds, an older image keeps working
against a newer schema, which is what makes image-only rollback safe.

## Managed services (P14-INFRA-02)

| Need         | Use                                                           | Settings that matter                                                                                     |
| ------------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| PostgreSQL   | Neon, Supabase, RDS, Cloud SQL, Azure Flexible Server (PG 16) | point-in-time recovery on (7+ days), TLS required (`?sslmode=require`), private network or IP allowlist  |
| Redis        | Upstash, ElastiCache, Memorystore, Redis Cloud (7+)           | **`maxmemory-policy noeviction`** (BullMQ loses jobs otherwise), persistence (AOF) on, TLS (`rediss://`) |
| Object store | S3, R2, GCS (S3 API), Backblaze B2                            | private bucket, versioning on, server-side encryption, lifecycle rule deleting `tmp/` after 1 day        |

Set `S3_ENDPOINT` only for non-AWS stores. Set `S3_PUBLIC_ENDPOINT` only if browsers reach the store
on another host. Signed URLs expire in 10–15 minutes, and the bucket itself is never public.

## Network, TLS and secrets (P14-INFRA-03, AC-14.2)

- **TLS** terminates at the platform's load balancer or ingress (managed certificates). Leave
  `COOKIE_SECURE` unset in production (it defaults to true and adds `__Host-` cookie prefixes) and set
  `TRUST_PROXY` to the number of proxy hops (usually `1`), so rate limits see real client IPs.
- **Private networking**: the database, Redis and workers sit on a private network. Only web and api
  are public. Workers make outbound calls only, to providers, research sites and social platforms.
  Research fetches go through `safeFetch`, which blocks private, link-local and metadata addresses
  (SSRF), so egress filtering is defence in depth, not a requirement.
- **Secrets** live only in the platform's secret store and GitHub environment secrets, never in the
  repository (`.env` is git-ignored; gitleaks runs on every PR and weekly). Each service gets only its
  own subset (see `docs/DEVELOPMENT.md`). Each app validates its config at start and refuses
  dangerous values in production (mock AI or social providers, missing `ENCRYPTION_KEY`, short JWT
  secrets).
- **Never in the frontend**: only `NEXT_PUBLIC_API_URL` reaches the browser.

### Key rotation

| Secret                                    | How to rotate                                                                                                                                                                                                                                                 | Impact                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `ENCRYPTION_KEY` (OAuth tokens at rest)   | 1. Set the new key as `ENCRYPTION_KEY` and the old one in `ENCRYPTION_KEY_PREVIOUS` on api and publishing-worker, then deploy. 2. Run `pnpm --filter @uvs/api keys:rotate` until it prints `"remaining":0`. 3. Remove `ENCRYPTION_KEY_PREVIOUS`, then deploy. | none; tokens are re-sealed in place |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Replace both and deploy the API.                                                                                                                                                                                                                              | everyone signs in again             |
| Database, Redis and S3 credentials        | Create the new credential, update the secret, deploy every service using it, then revoke the old one.                                                                                                                                                         | none if done in that order          |
| Provider and platform keys                | Same as above. A revoked social app secret makes accounts show "reconnect".                                                                                                                                                                                   | users may need to reconnect         |

The rotation command is idempotent, never prints token material, and skips any token refreshed in
the meantime (it was already sealed with the new key).

## Backups and restore (P14-INFRA-04, AC-14.3)

- **Primary**: the managed database's point-in-time recovery.
- **Secondary**: a nightly logical dump, kept somewhere else:

  ```bash
  DATABASE_URL=... BACKUP_RETENTION_DAYS=14 infrastructure/scripts/backup-db.sh /backups
  ```

  Copy `/backups` to a different account or provider (for example `aws s3 sync` to a bucket with
  Object Lock).

- **Object storage**: bucket versioning plus a replication rule to another region or provider.
  Rendered videos and generated assets can be regenerated, but uploads cannot.
- **Restore drill**, monthly and after schema-heavy releases:

  ```bash
  DATABASE_URL=<replica or snapshot> infrastructure/scripts/test-restore.sh
  # OK: restored 40 tables, 279 rows, 14 migrations from uvs-....dump (156K)
  ```

  It dumps, restores into a throwaway database, compares the row count of every table and the
  applied migrations, then drops the scratch database. It last ran on 2026-12-08 against the
  development database and passed. `restore-db.sh` refuses a corrupted dump (checksum) or a
  non-empty target unless `FORCE=1`.

Recovery objectives with these defaults: **RPO** of minutes (PITR) or 24 h (dump only). **RTO**
under 1 hour for the database. Services are stateless and redeploy from their images.

## Retention and cleanup (P14-QA-03)

The API runs a sweep every `RETENTION_INTERVAL_MIN` minutes (default 60; `0` turns it off). Run one
by hand or from a cron job with `pnpm --filter @uvs/api retention:run`. Several replicas sweeping at
once is safe: every step is conditional and idempotent.

| Data                                       | Kept for                         | Then                                                                |
| ------------------------------------------ | -------------------------------- | ------------------------------------------------------------------- |
| OAuth states (live 10 min)                 | 1 day after expiry or use        | deleted                                                             |
| Sessions and refresh tokens                | 30 days after expiry or sign-out | deleted (security history window)                                   |
| Uploads never completed (`PENDING_UPLOAD`) | 1 day                            | object deleted, asset marked deleted                                |
| Failed generations                         | 7 days                           | object deleted, asset marked deleted                                |
| Deleted assets                             | row kept for provenance          | object deleted again after 30 days, in case the first delete failed |
| Worker temp files (`TEMP_STORAGE_PATH`)    | until the job ends               | crash leftovers older than 6 h are swept hourly by each worker      |

Assets still used by any scene, selection or video are never touched. A storage error leaves the
record unchanged for the next sweep.

## Security checks (P14-QA-01, P14-QA-02, AC-14.4)

| Check                                                    | Where                                                            | Fails the build on                                   |
| -------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------- |
| `pnpm audit --prod`                                      | `security.yml` (PR, push, weekly)                                | high or critical advisories                          |
| gitleaks (full history)                                  | `security.yml`                                                   | any secret (`.gitleaks.toml` lists dev placeholders) |
| Trivy filesystem: vulnerabilities, misconfig, secrets    | `security.yml`                                                   | fixable high or critical                             |
| Trivy image                                              | every deploy                                                     | fixable high or critical                             |
| Route sweep: refused signed out, 400/404 cross-owner     | `apps/api/test/security-sweep.e2e-spec.ts`                       | any route that leaks or mutates                      |
| Auth, CSRF, rate limits, uploads, SSRF, prompt injection | API e2e and package tests (`docs/RUNBOOKS.md#security-test-map`) | any regression                                       |
| End-to-end smoke                                         | `pnpm smoke` after each deploy                                   | any step                                             |

The route sweep finds every registered route, so a new endpoint is covered without editing the test.
