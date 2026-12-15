# 01 · Application overview

QA audit, 15 Dec 2026. Written from the code on `main` (commit `10e2858`) and from running the whole
stack locally. Live deployment: web on Vercel (`ai-video-studio-five-phi.vercel.app`), backend on
Render's free plan (one container running the API and all four workers).

## What the product is

A video studio that turns an idea, a brief, a script or the user's own photos and clips into a short
video. It writes the script, makes narration, pictures, music, sound effects and subtitles, renders an
MP4 with FFmpeg, checks it, and holds it for human approval of that exact revision before it can be
published to YouTube, Instagram, TikTok or Facebook.

It is **not** a free-form timeline editor (no tracks, clip trimming or splitting). "Manual mode" means
the user controls the brief, the script scene by scene, each scene's media and the render settings.

## Architecture

```text
Browser ──▶ apps/web (Next.js 16, App Router) ──/api/v1 rewrite──▶ apps/api (NestJS 12)
                                                                   │  PostgreSQL (Prisma 7, 42 models)
                                                                   │  Redis + BullMQ (5 queues)
                                                                   │  Files: S3, or the StoredFile table when no bucket is set
                     ┌───────────────────────┬─────────────────────┼──────────────────────┐
              content-worker        verification-worker       video-worker          publishing-worker
       understand, research,      claims vs. evidence,     voice, pictures, motion,   OAuth refresh, upload,
       script, translation        snapshots                music, render, analyse     schedule, stats
```

| Layer       | Technology                                                                                                                                                                                                |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo    | pnpm 10 workspaces + Turborepo, TypeScript 6, Node 22.23                                                                                                                                                  |
| Web         | Next.js 16 (standalone output), Tailwind 4, TanStack Query; same-origin API through a rewrite so auth cookies are first-party                                                                             |
| API         | NestJS 12, Zod validation on every body/query, global exception filter with request ids, helmet, throttler                                                                                                |
| Data        | PostgreSQL + Prisma (`uvs` schema on Render), 42 models; every query is filtered by `ownerId`                                                                                                             |
| Queues      | BullMQ on Redis: `content`, `verification`, `video`, `render`, `publishing`; each job also has a `GenerationJob` row (status, progress, attempts, error)                                                  |
| Files       | S3-compatible bucket, or Postgres (`StoredFile`, up to 100 MB each) reached through signed, expiring links served by the API                                                                              |
| Text AI     | OpenAI → Gemini (several free models in turn) → Claude, with failover and cool-down; keyless `mock` writer in development only                                                                            |
| Voice       | ElevenLabs, Azure Speech (free F0), Gemini TTS, espeak-ng (free, robotic); Piper Nepali voice for song mode                                                                                               |
| Pictures    | OpenAI images, Cloudflare Workers AI (FLUX.2 klein, free tier), or in-house generated landscape "illustrations" (no subject)                                                                              |
| Motion      | `free`: FFmpeg "living picture" moves; `gemini`: Google video model (paid)                                                                                                                                |
| Music / SFX | Original beds synthesized in code (moods CALM, UPBEAT, PLAYFUL, EPIC, CORPORATE, NURSERY), six synthesized effects; FluidSynth soundfont for songs                                                        |
| Render      | FFmpeg (one timebase per clip, transitions, Ken Burns, burned word-by-word captions with libass, watermark, brand kit), validation by FFprobe (codec, size, fps, duration, A/V length, decode, subtitles) |
| Publishing  | OAuth with PKCE, encrypted tokens, idempotent publish jobs, scheduling by time zone, mock adapter for development                                                                                         |

## Main workflow

```text
Project → content item (mode + brief) → [chat: understanding → intent card]
  → (fact-check on) research → claims → verification gate
  → script (versions; edit = new version; issues block media)
  → media (voice per scene, visual per scene, subtitles; user can swap any scene's media from the library)
  → render (new immutable revision; formats 9:16, 4:5, 1:1, 16:9; 24/25/30 fps) → validation
  → review: approve the exact revision + checksum → publish now / schedule
Autopilot: script → media → render without clicks, stopping at review (and at verification when on).
```

### Video modes (what "Auto" and "Manual" map to)

| Mode          | User gives                       | Studio does                                                                      |
| ------------- | -------------------------------- | -------------------------------------------------------------------------------- |
| `IDEA`        | one line                         | everything (this is the "Auto mode" of the audit prompt, with autopilot on)      |
| `BRIEF`       | script/steps, hook, CTA, assets  | uses them as the backbone, suggests what is missing                              |
| `FOOTAGE`     | own photos/clips (required)      | one scene per asset, in order, transitions, narration (the "raw media" workflow) |
| `KIDS_RHYME`  | topic, optional mascot/reference | original rhyme, mascot, nursery music, optional sung version                     |
| `EXACT_BRIEF` | own script (required)            | narration word for word (the strictest "Manual mode")                            |
| `PRODUCT`     | product details                  | verified features only, price as given, CTA link                                 |

A reference **video** can be uploaded: the worker measures its length, frame, cut positions and pace,
and the new video follows that rhythm. Its footage is never used.

## Pages (web)

`/login`, `/dashboard`, `/projects`, `/projects/new`, `/projects/:id` (+ `/chat`, `/rules`, `/settings`),
`/content/:id` (+ `/script`, `/media`, `/video`, `/review`), `/media` (library), `/publishing`,
`/rules`, `/rules/:id`, `/audiences`, `/audiences/:id`, `/integrations` (+ OAuth callback),
`/operations`, `/settings`, `/privacy`, `/terms`.

## API (135 routes under `/api/v1`)

| Area            | Routes                                                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Auth / users    | `GET auth/csrf`, `POST auth/login`, `POST auth/refresh`, `POST auth/logout`, `GET auth/me`, `PATCH users/me`               |
| Projects        | `GET/POST projects`, `GET/PATCH/DELETE projects/:id` (delete = archive), `POST projects/:id/restore`                       |
| Content items   | `GET/POST projects/:id/content-items`, `GET/PATCH content-items/:id`, progress, autopilot (`GET`, `POST advance`)          |
| Chat            | conversations, messages, retry, classify, message → content item                                                           |
| Research / fact | research, reports, snapshots, sources actions/audit, verify, claims, reviews, finalize, gate                               |
| Scripts         | generate, list, versions, `GET/PATCH script-versions/:id` (edit = new version)                                             |
| Media           | voices (+ kids), `POST script-versions/:id/media/generate`, `GET …/media`, `PUT …/media/:scene/:role`, planned SRT         |
| Assets          | `POST assets/upload-url`, `POST assets/confirm`, list/get/patch/delete, `POST assets/:id/analyse`                          |
| Videos          | render options, `POST script-versions/:id/videos`, list, get, SRT                                                          |
| Review          | approve / reject revision, approval, publishability, item approvals                                                        |
| Publishing      | defaults, preview, publish, schedule, jobs, stats, retry, cancel                                                           |
| Social          | platforms, app credentials (admin), accounts, OAuth callback, project channels                                             |
| Operations      | dashboard, notifications, usage, metrics, dead letters (retry/discard), jobs (`GET`, events SSE, cancel)                   |
| Rules           | content rules (versioned), audience profiles (versioned), project overrides, resolved context, context snapshots, settings |
| Health          | `GET health`, `GET health/ready` (DB, Redis, storage, AI key present)                                                      |
| Files           | `GET/HEAD/PUT files/:token` (database-kept files, signed links)                                                            |

## Security model

HS256 access JWT (15 min, `HttpOnly` cookie) checked against an active session on every request;
rotating refresh token stored as an HMAC (replay after a 10 s grace revokes the session); double-submit
CSRF token on every mutating request including login; login rate limit per IP; owner scoping in every
service (another owner's record is 404); strict Zod schemas on most bodies; upload allowlist + magic
byte check + declared size check; OAuth tokens encrypted with key rotation; mock providers refused in
production.

## Environment variables

All listed in `.env.example`; each app validates its own subset with Zod at start-up and names what is
missing. Required: `DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` (and
`ENCRYPTION_KEY` in production). Generation quality depends on optional keys: a text AI key
(`GEMINI_API_KEY` free), a picture provider (`CLOUDFLARE_*` free or `IMAGE_PROVIDER_API_KEY`), a
natural voice (`AZURE_SPEECH_*` free F0, `ELEVENLABS_API_KEY`, or Gemini TTS).

## Existing automated tests

669 tests before this audit and 675 after it (the audit added regression tests for its fixes): Vitest unit tests in every package, API e2e tests with Supertest against a real
Postgres, worker tests that render real tiny videos with FFmpeg, and the live scripts in
`infrastructure/scripts` (smoke, 8 scenarios × auto/manual, 41 edge cases). This audit adds
`infrastructure/scripts/qa-audit/` (API/E2E harness with FFprobe media checks, and a Playwright UI
pass).
