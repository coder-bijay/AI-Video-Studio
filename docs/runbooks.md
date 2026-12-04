# Operations runbooks

## Deploy order

1. `deploy-api` runs `prisma migrate deploy` **before** rolling out the new API image. Migrations must be backwards-compatible with the previous API and worker versions (expand → migrate → contract).
2. Workers deploy independently on their own path filters. Queue payloads carry `schemaVersion`. A worker must accept the current and previous version before a producer starts emitting a new one.
3. Web deploys last; it only talks to `/api/v1`.

**Rollback:** redeploy the previous image tag (images are tagged by commit SHA). Never roll back a migration that dropped data; ship a forward fix instead.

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

## Sessions and JWT secrets

Sessions live in the `Session` table. Refresh tokens are single-use and stored only as an HMAC keyed with `JWT_REFRESH_SECRET`.

- **Sign one user out everywhere:** `UPDATE "Session" SET "revokedAt" = now(), "revokedReason" = 'admin' WHERE "userId" = '<id>' AND "revokedAt" IS NULL;` Access tokens stop working on their next request.
- **Suspected token theft:** look for `revokedReason = 'reuse'` rows and the `refresh token reuse` warning in API logs. The session is already revoked; ask the user to sign in again and change their password.
- **Rotating `JWT_REFRESH_SECRET`** invalidates every refresh token (everyone signs in again within 15 minutes). Rotating `JWT_ACCESS_SECRET` ends all access tokens immediately; refresh tokens still work.
- Expired and long-revoked sessions are purged for a user each time they sign in.

## Backups and restore drill (monthly)

1. Restore the latest snapshot into a scratch database.
2. Point a staging API at it and check `/api/v1/ready`.
3. Open a finalized research report and an approved video, and confirm the checksum matches its object in storage.
4. Record how long the restore took, and compare it against the RTO target.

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
- **Voice:** rendering fails rather than shipping a silent video when a voice is configured. Already-generated narration is reused on retry.
- **Search:** no sources means claims stay `UNVERIFIED`. The gate blocks, so no factual content goes out unverified.
- **Social platforms:** destinations are independent; one failing doesn't block the others.

## Data retention (to finalize)

- Temporary render directories are removed after every job, whether it succeeds or fails.
- Proposal: delete unconfirmed uploads after 24 hours, unapproved render revisions after 90 days, and generated assets with their project when it is deleted. Keep approved revisions and audit events.
