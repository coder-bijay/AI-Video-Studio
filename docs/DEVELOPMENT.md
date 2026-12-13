# Local development

## Prerequisites

- Node.js 22.12+ (`.nvmrc`), pnpm 10 (`npm i -g pnpm@10`)
- Docker (for PostgreSQL, Redis and MinIO)

## First run

```bash
pnpm install
cp .env.example .env        # fill in secrets locally; never commit .env
pnpm infra:up               # postgres :5432, redis :6379, minio :9000 (console :9001)
pnpm db:migrate             # apply Prisma migrations to the dev database
pnpm build                  # builds packages + the create-user CLI
pnpm --filter @uvs/api user:create -- --email you@example.com --name "Your Name"
pnpm db:seed -- --email you@example.com   # optional: sample projects (idempotent)
pnpm dev                    # web :3000, api :4000, workers (health ports 4101-4104)
```

### What `pnpm dev` / `npm run dev` does for you

`dev` first runs `infrastructure/scripts/dev-setup.mjs` (also `pnpm dev:setup` on its own), so after
the first run a plain `npm run dev` is enough:

1. runs `pnpm install --frozen-lockfile` (fast when nothing changed) so new workspace packages are
   linked after a pull, then creates `.env` from `.env.example` if it is missing;
2. skips Docker if postgres, redis and minio already answer on 5432/6379/9000; otherwise opens
   Docker Desktop (macOS) when needed, restarts the containers this folder created before (keeps
   your data), or runs `docker compose up -d --wait postgres redis minio` on a fresh machine;
3. runs `prisma migrate status` and applies only pending migrations (`migrate deploy`). If the
   database holds migrations this repo does not know (an older schema) it stops and changes nothing:
   point `DATABASE_URL` at a fresh database or reset that one yourself.

Then turbo builds the packages, generates the Prisma client and starts web, API and workers.
`DEV_SKIP_INSTALL=1`, `DEV_SKIP_INFRA=1` or `DEV_SKIP_MIGRATE=1` skip those steps; `pnpm dev:apps` starts only the apps.

There is no public sign-up. `user:create` creates the workspace user, or resets the password
(and ends all sessions) if the user exists. It prompts for the password, or reads `UVS_PASSWORD`.

## Authentication model (Phase 1)

- The browser only talks to the web origin; Next.js rewrites `/api/v1/*` to the API
  (`API_INTERNAL_URL`), so auth cookies are first-party.
- **Access token:** HS256 JWT, 15 min, `HttpOnly` cookie `uvs_at`. Every request also checks
  that its session is still active, so logout and revocation take effect immediately.
- **Refresh token:** opaque random value, `HttpOnly` cookie `uvs_rt`, stored only as an
  HMAC hash. It rotates on every refresh. Replaying an already-used token after the grace
  window (`REFRESH_REUSE_GRACE_SEC`) revokes the whole session. Inside the window (two tabs
  refreshing at once) both succeed.
- **CSRF:** double-submit token. `GET /auth/csrf` sets the readable `uvs_csrf` cookie and every
  POST/PATCH/PUT/DELETE must echo it in `X-CSRF-Token`. Login is covered too.
- On HTTPS (`COOKIE_SECURE`, default in production) cookies are `Secure` with the `__Host-` prefix.
- Login is rate-limited per IP (`AUTH_RATE_LIMIT_PER_MIN`) and gives the same error for
  unknown emails and wrong passwords.
- **Owner scoping:** controllers take the owner from `@CurrentUser()` and services filter every
  query by `ownerId`. Another owner's record returns 404, never 403.

Health checks:

| Service                                            | URL                                       |
| -------------------------------------------------- | ----------------------------------------- |
| API liveness                                       | http://localhost:4000/api/v1/health       |
| API readiness (DB, Redis, storage)                 | http://localhost:4000/api/v1/health/ready |
| Web                                                | http://localhost:3000/api/health          |
| content / verification / video / publishing worker | http://localhost:4101..4104/health        |

## Common commands

| Command                                       | What it does                                     |
| --------------------------------------------- | ------------------------------------------------ |
| `pnpm build`                                  | Build everything (packages first, via Turborepo) |
| `pnpm build:affected`                         | Build only what changed since `origin/develop`   |
| `pnpm lint` / `pnpm typecheck` / `pnpm test`  | Quality gates (same as CI)                       |
| `pnpm format`                                 | Prettier write                                   |
| `pnpm db:generate`                            | Regenerate the Prisma client                     |
| `pnpm --filter @uvs/api dev`                  | Run a single app                                 |
| `docker compose --profile apps up -d --build` | Run the whole stack in containers                |

## Environment variables

All variables are listed in `.env.example` (PRD §17). Each app validates its own subset at startup
with Zod (`packages/config`) and fails fast, naming the missing variables without printing values.

| Variable                                                                  | Used by                  | Notes                                                                                                                       |
| ------------------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                            | api, workers, migrations | PostgreSQL connection string                                                                                                |
| `REDIS_URL`                                                               | api, workers             | BullMQ queues                                                                                                               |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | api, video-worker        | MinIO locally, managed S3 in production                                                                                     |
| `PORT`, `WEB_URL`                                                         | api                      | API port, allowed CORS origin                                                                                               |
| `NEXT_PUBLIC_API_URL`                                                     | web                      | Public. Never put secrets in `NEXT_PUBLIC_*`                                                                                |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`               | api                      | Phase 1 / 11                                                                                                                |
| `AI_PROVIDER`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL`        | content-worker           | `openai` if a key is set, else `mock` (keyless heuristic analyser, refused in production). Model defaults to `gpt-5.4-mini` |
| `RESEARCH_FETCH_TIMEOUT_MS`, `RESEARCH_MAX_PAGE_BYTES`                    | content-worker           | Per-page time and size limits for research retrieval (defaults 10 s, 2 MB)                                                  |
| `ELEVENLABS_*`, `IMAGE_PROVIDER_API_KEY`, `VIDEO_PROVIDER_API_KEY`        | workers                  | Provider adapters (later phases)                                                                                            |
| `*_WORKER_CONCURRENCY`, `HEALTH_PORT`                                     | workers                  | Concurrency and health endpoint port                                                                                        |
| `FFMPEG_PATH`, `TEMP_STORAGE_PATH`                                        | video-worker             | Media tooling                                                                                                               |
| `LOG_LEVEL`                                                               | all                      | `info` by default                                                                                                           |
| `ENCRYPTION_KEY_PREVIOUS`, `RETENTION_INTERVAL_MIN`                       | api, publishing-worker   | Key rotation (decrypt-only old keys) and the retention sweep interval; see `infrastructure/README.md`                       |
| `AUTOPILOT_INTERVAL_SEC`                                                  | api                      | Seconds between autopilot sweeps (script → media → render, stopping at review). 0 turns it off                              |

## MinIO image

MinIO no longer publishes community images to Docker Hub. Compose uses `quay.io/minio/minio`.
If your registry access differs, set `MINIO_IMAGE` to another S3-compatible MinIO build.

## Testing conventions

| Kind                     | Location                            | Runner                                              |
| ------------------------ | ----------------------------------- | --------------------------------------------------- |
| Unit (packages, workers) | `src/**/*.test.ts` next to the code | Vitest                                              |
| Unit (API)               | `apps/api/src/**/*.spec.ts`         | Vitest + SWC (keeps decorator metadata for Nest DI) |
| API e2e / integration    | `apps/api/test/**/*.e2e-spec.ts`    | Vitest + Supertest                                  |
| Worker contract tests    | `apps/*-worker/src/**/*.test.ts`    | Vitest, against payload schemas                     |

- Integration tests use the separate `universal_video_test` database (`TEST_DATABASE_URL`),
  created automatically by the Postgres container. Never point tests at dev data.
- Provider calls (OpenAI, ElevenLabs, image/video, social APIs) always use mock adapters in tests.
  CI never makes paid API calls.
- Business rules (verification policy, approval checks) need unit tests for both pass and failure paths.

## Tests that need services

- API e2e tests use `universal_video_test` (or `TEST_DATABASE_URL`). The queue is replaced with an in-memory fake.
- Worker tests use their own database, `universal_video_worker_test` (or `WORKER_TEST_DATABASE_URL`), because Turbo runs
  suites in parallel and both truncate tables. Create it once and run `DATABASE_URL=<worker test url> pnpm db:deploy`.
- The verification worker uses `universal_video_verification_test` (or `VERIFICATION_TEST_DATABASE_URL`) for the same reason.
- The video worker uses `universal_video_video_test` (or `VIDEO_TEST_DATABASE_URL`). Its tests use in-memory storage.
- `packages/queue` round-trip tests need a real Redis. They use DB 15 (`QUEUE_TEST_REDIS_URL`) so development queues are untouched.

## Research (Phase 5)

- `POST /content-items/:id/research` builds a plan from the frozen rules context (risk, category, freshness) and
  returns 202 with a job. The content worker searches (Wikipedia API, fixed host), fetches each result through
  `safeFetch` and stores every source with provenance, including the ones that failed.
- `safeFetch` is the only way untrusted URLs are fetched: http(s) on ports 80/443, every resolved address must be
  public, the connection is pinned to the checked address, redirects are re-validated, and size, time and content type
  are bounded.
- Evidence excerpts are sentences copied verbatim from the page. Nothing is summarised or generated.
- Curation (`POST /sources/:id/actions`: exclude, include, flag, unflag) needs a reason and is kept in an append-only
  audit trail. `POST /research-reports/:id/snapshots` freezes the current curation as a new immutable version;
  verification (Phase 6) runs against a snapshot.
- If the search host is unreachable (for example in a sandbox with restricted egress), the run completes with gaps and
  no sources. It never falls back to invented sources.

## Verification gate (Phase 6)

- Claims are checked against a frozen research snapshot by deterministic, explainable rules
  (`packages/verification-core`). Evidence is always a sentence quoted from a stored source.
- Only `VERIFIED` and `NOT_APPLICABLE` claims may be asserted. Others must be corrected, reworded or removed, and
  `NEEDS_HUMAN_REVIEW` needs a recorded decision. Every decision needs a rationale and is logged with the policy
  version.
- `POST /research-reports/:id/finalize` freezes a versioned verification snapshot. Any later change to a claim or the
  research snapshot makes it stale, and the gate closes until it is finalised again.
- Every factual generation path must call `VerificationGateService.assertAllowed`. Never rely on the UI to block.

## Scripts (Phase 7)

- Script versions are immutable. Generating, translating and editing always add a new `ScriptVersion`. Each one
  records the context, research and verification snapshots it was built from.
- Factual scenes may cite only claims from the verification snapshot. Every saved version is re-checked
  (`scriptIssues` in `@uvs/verification-core`), and a version with blocking issues is stored but marked
  `traceable: false`.
- Generation runs on the content worker (`content.script`). With no LLM key configured, the mock provider writes a
  deterministic script and a partial Nepali translation, flagged for review.
- To try Nepali locally, add `ne` to the project's languages.

## Media (Phase 8)

- Browsers upload straight to object storage with a signed PUT URL, so the bucket must allow CORS `PUT` from the
  web origin. MinIO allows all origins by default. On S3, add a CORS rule for `WEB_URL`.
- Without `ELEVENLABS_API_KEY` or `IMAGE_PROVIDER_API_KEY`, the video worker makes placeholder audio and images
  (licence text says so). The worker refuses to start in production without them.
- Any S3-compatible server works for local runs. If Docker is unavailable, an S3 emulator such as `s3rver` will
  do: configure the bucket with a CORS rule, and use the emulator's own access keys in `.env`.

## Rendering (Phase 9)

- The video worker needs `ffmpeg` and `ffprobe` with libass (the Docker image installs them with Noto fonts).
  A blank `FFMPEG_PATH` means the binary on `PATH`.
- Set `MOTION_PROVIDER=mock` for both the API and the video worker to try AI-animation and hybrid renders locally.
- Set `MOTION_PROVIDER=free` for both to animate scenes at no cost with FFmpeg living-picture clips.
- Set `MOTION_PROVIDER=gemini` (with `GEMINI_API_KEY` on a billed project) for both to animate scenes with Google's video model. `GEMINI_VIDEO_RESOLUTION=360p` keeps test clips cheap.
  It is refused in production.
- Render scratch files live in `TEMP_STORAGE_PATH/videos/<videoId>` and are removed when the job ends.
