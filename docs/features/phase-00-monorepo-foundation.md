# Phase 0 — Monorepo and infrastructure foundation

| Field           | Value                                                     |
| --------------- | --------------------------------------------------------- |
| Branch          | `feature/phase-00-monorepo-foundation`                    |
| Priority        | P0                                                        |
| Epic            | US-EPIC-01 Platform Foundation                            |
| Depends on      | —                                                         |
| PRD reference   | [PRD](../requirements/PRD.md) §10, §17, §18               |
| Main code areas | all apps, all packages, docker-compose, .github/workflows |
| Status          | Not started                                               |

**Goal:** Create a shared workspace with independently deployable apps and workers.

## Repository and tooling

- [x] `P00-REPO-01` Initialize pnpm workspace and Turborepo.
- [x] `P00-REPO-02` Create apps/web, apps/api, apps/content-worker, apps/verification-worker, apps/video-worker and apps/publishing-worker.
- [x] `P00-REPO-03` Create shared packages: types, validation, API client, database, queue, storage, AI/research/verification/video/publishing core, logger and config.
- [x] `P00-REPO-04` Configure shared TypeScript, ESLint, Prettier, path aliases and package boundaries.
- [x] `P00-REPO-05` Add root scripts for dev, build, lint, typecheck, test and affected builds.

## Local infrastructure

- [x] `P00-INFRA-01` Add Docker Compose for PostgreSQL, Redis and MinIO with health checks and volumes.
- [x] `P00-INFRA-02` Create independent Dockerfiles for web, API and each worker.
- [x] `P00-INFRA-03` Include FFmpeg, Chromium/Remotion dependencies and fonts in video-worker image.
- [x] `P00-INFRA-04` Document environment variables and local setup.

## Quality

- [x] `P00-QA-01` Add CI for frozen pnpm install, lint, typecheck and build.
- [x] `P00-QA-02` Set up unit/integration testing conventions and test database.

## Acceptance criteria

- [x] AC-00.1: Clean checkout installs and builds with pnpm.
- [x] AC-00.2: All services start locally and can build independently.
- [ ] AC-00.3: PostgreSQL, Redis and MinIO pass health checks. _(Postgres + Redis verified; MinIO not yet verified because its image could not be pulled in the build sandbox — verify with `pnpm infra:up` locally.)_
- [x] AC-00.4: CI validates lint, types and builds. _(Confirmed on GitHub Actions: PRs #2, #4 and #5 passed lint, typecheck, tests, build, the six Docker builds and the security scans.)_

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
