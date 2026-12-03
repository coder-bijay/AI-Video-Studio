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
pnpm dev                    # web :3000, api :4000, workers (health ports 4101-4104)
```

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

| Variable                                                                       | Used by                  | Notes                                        |
| ------------------------------------------------------------------------------ | ------------------------ | -------------------------------------------- |
| `DATABASE_URL`                                                                 | api, workers, migrations | PostgreSQL connection string                 |
| `REDIS_URL`                                                                    | api, workers             | BullMQ queues                                |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`      | api, video-worker        | MinIO locally, managed S3 in production      |
| `PORT`, `WEB_URL`                                                              | api                      | API port, allowed CORS origin                |
| `NEXT_PUBLIC_API_URL`                                                          | web                      | Public. Never put secrets in `NEXT_PUBLIC_*` |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`                    | api                      | Phase 1 / 11                                 |
| `OPENAI_*`, `ELEVENLABS_*`, `IMAGE_PROVIDER_API_KEY`, `VIDEO_PROVIDER_API_KEY` | workers                  | Provider adapters                            |
| `*_WORKER_CONCURRENCY`, `HEALTH_PORT`                                          | workers                  | Concurrency and health endpoint port         |
| `FFMPEG_PATH`, `TEMP_STORAGE_PATH`                                             | video-worker             | Media tooling                                |
| `LOG_LEVEL`                                                                    | all                      | `info` by default                            |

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
