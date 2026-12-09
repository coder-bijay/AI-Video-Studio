# Phase 14 — Production hardening and rollout

| Field           | Value                                       |
| --------------- | ------------------------------------------- |
| Branch          | `feature/phase-14-production-hardening`     |
| Priority        | P0                                          |
| Epic            | US-EPIC-12 Operations & Production          |
| Depends on      | [Phase 0](phase-00-monorepo-foundation.md)  |
| PRD reference   | [PRD](../requirements/PRD.md) §15, §16, §18 |
| Main code areas | infrastructure, .github/workflows           |
| Status          | Done                                        |

**Goal:** Deploy services independently with secure operations.

## Infrastructure

- [x] `P14-INFRA-01` Create separate CI/CD workflows for web, API and workers.
- [x] `P14-INFRA-02` Configure managed PostgreSQL, Redis and object storage.
- [x] `P14-INFRA-03` Configure TLS, private networking, secrets management and key rotation.
- [x] `P14-INFRA-04` Add backups and test restore.
- [x] `P14-INFRA-05` Add health checks, rollback and migration sequencing.

## Security/QA

- [x] `P14-QA-01` Run dependency, container and secret scans.
- [x] `P14-QA-02` Test authorization, uploads, rate limits and prompt-injection defenses.
- [x] `P14-QA-03` Test retention/deletion and temp-media cleanup.
- [x] `P14-QA-04` Run end-to-end prompt→verification→render→approval→publish tests.
- [x] `P14-QA-05` Document incidents, provider outage behavior and recovery runbooks.

## Acceptance criteria

- [x] AC-14.1: Services deploy independently.
- [x] AC-14.2: Production secrets are outside source control.
- [x] AC-14.3: Backups/restores are tested.
- [x] AC-14.4: Critical end-to-end and security checks pass.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).

## How it was built

- **Independent deploys (`P14-INFRA-01`, `P14-INFRA-05`, AC-14.1):** one workflow per service
  (`deploy-<service>.yml`), each triggered only by its own paths. All of them call the reusable
  `_deploy-service.yml`: build, Trivy image scan (fails on fixable high and critical), push to GHCR with a
  `sha-` tag, migrations (API only, before the deploy, expand-only), the platform's deploy hook, then a
  health wait. Rollback = rerun with `image_tag`; it skips the build and never migrates.
- **Managed services, TLS, networking, secrets, key rotation (`P14-INFRA-02`, `P14-INFRA-03`, AC-14.2):**
  documented in `infrastructure/README.md`. New `keys:rotate` command (`resealTokens`) re-encrypts every
  stored social token with the new `ENCRYPTION_KEY`, so the previous key can be removed. Exercised on the
  dev database: 3 accounts rotated, rerun was a no-op, rotated back.
- **Backups (`P14-INFRA-04`, AC-14.3):** `backup-db.sh` (pg_dump custom format, sha256, pruning),
  `restore-db.sh` (checksum check, refuses non-empty targets), `test-restore.sh` (restore into a scratch
  database and compare every table's row count and the migrations). Run on 2026-12-08: 40 tables, 279 rows
  and 14 migrations matched. A corrupted dump and a non-empty target were both refused.
- **Scans (`P14-QA-01`):** `security.yml` runs `pnpm audit --prod`, gitleaks (with `.gitleaks.toml`) and
  Trivy filesystem (vulnerabilities, misconfiguration, secrets) on PRs, pushes and weekly. The audit found
  one high advisory (`effect` ReDoS, via `@prisma/config`); it is fixed with a pnpm override and the audit
  is now clean.
- **Security tests (`P14-QA-02`):** `security-sweep.e2e-spec.ts` discovers every registered route (118).
  Signed out, each one is refused. As another user, every route given the first user's real ids answers
  only 400 or 404, and the first user's data stays unchanged. New routes are covered automatically. This
  adds to the existing auth, CSRF, rate-limit, upload, SSRF and prompt-injection tests.
- **Retention (`P14-QA-03`):** `RetentionService` runs hourly in the API (`RETENTION_INTERVAL_MIN`) and from
  `retention:run`. It removes expired OAuth states and long-ended sessions; retires abandoned uploads and
  old failed assets (object first, then the row, only if unreferenced); and re-purges old tombstones' objects.
  Workers sweep crash leftovers from `TEMP_STORAGE_PATH`. Covered by `retention.e2e-spec.ts` (including the
  storage-failure case) and `temp.test.ts`.
- **End to end (`P14-QA-04`, AC-14.4):** `pnpm smoke` drives the live stack. Steps: prompt → understanding
  → the gate refuses a script before research → research. Then either verification and claim review, or,
  with no reachable search, the gate is proven closed and the run continues on the fictional path. After
  that: script → voice, images and subtitles → render → publishing refused before approval → a wrong
  checksum is refused → approval → mock account connect → publish → idempotent replay → published. Passed
  locally in about 52 s.
- **Runbooks (`P14-QA-05`):** `docs/RUNBOOKS.md` covers severity levels, the incident checklist, behavior
  for each dependency outage, retrying dead letters, stuck or lost queues, database restore, an exposed
  secret, a wrong publish, runaway cost, and a map of where each security concern is tested.
