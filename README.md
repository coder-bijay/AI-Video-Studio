# Universal AI Video Studio

A platform that turns any topic or prompt into short-form videos. Each video is researched,
verified, scripted, narrated, composed, reviewed and then published. It handles factual,
fictional, mixed, educational, children's and product content. Factual claims must be
verified before a script can be generated, and a person must approve the exact rendered
revision before it can be published.

## Documentation

| Doc                                                                        | What it covers                                                   |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| [docs/requirements/PRD.md](docs/requirements/PRD.md)                       | Product requirements, functional spec and technical architecture |
| [docs/requirements/TASK-BREAKDOWN.md](docs/requirements/TASK-BREAKDOWN.md) | Original feature-wise development plan                           |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)                               | Architecture summary, folder structure, data model and pipeline  |
| [docs/features/README.md](docs/features/README.md)                         | Feature backlog: one task file and one branch per phase          |

## Stack

pnpm + Turborepo · Next.js · NestJS · PostgreSQL/Prisma · Redis/BullMQ · S3/MinIO · Remotion + FFmpeg · OpenAI · ElevenLabs

## Quick start

```bash
pnpm install && pnpm dev   # dev also creates .env, starts Docker services and migrates
```

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for details. Never commit real secrets.
