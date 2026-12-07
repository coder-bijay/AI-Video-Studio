# AI-Video-Studio

Turn any topic into **researched, verified, scripted, narrated and publishable** short-form vertical videos.
Cat facts, science for kids, motorcycle reviews, bedtime stories — the platform is topic-independent, and
research plus claim-level verification is a **server-enforced gate** for anything factual.

> Progress against the feature-wise task breakdown lives in **[ROADMAP.md](ROADMAP.md)**.

## How it works

In the app: **＋ New video** → describe any topic, pick a length (15–90 s), language and project, and optionally drop your own photos/clips. The workspace then walks you through seven steps: **Idea → Fact-check → Script → Voice & media → Video & review → Export → Post**. Every video stays in **My videos**, where you can open it to edit or regenerate it, or re-create it as a new version. A project can be archived (hidden, nothing lost), restored, or deleted for good (type its name to confirm).

**Manual or Auto.** Manual runs the seven steps by hand. **Auto** does facts, script, voice, scene photos (your own first, then public domain photos — CC0 / Public Domain Mark from curated collections, never Flickr's self-labelled uploads — or an animated background), render and thumbnail by itself and stops at review; facts that no real source backs are left out, never approved. After you approve, **Post to all linked accounts** posts to every connected account (or one channel) with the script's title, platform hashtags and the auto thumbnail, after one confirmation; or pick accounts and edit details in the Post step.

**Pictures:** [docs/flow-diagram.pdf](docs/flow-diagram.pdf) (pipeline, architecture, posting, project lifecycle) and [docs/user-guide.pdf](docs/user-guide.pdf) (where things are, the seven steps, social setup, quick fixes).


```
prompt → classify → research plan → sources & evidence → claim verification ─┐
                                                                             │ hard gate
           publish ← exact-revision approval ← render ← voice/visuals ← script ┘
```

1. **Chat** — describe a video inside a project. The content worker classifies it (factual, fictional, mixed, opinion, instructional), detects audience and risk, and asks for clarification when needed.
2. **Research** — claims are extracted and a research plan is built. Sources are fetched through an SSRF-safe retriever, deduplicated and linked to claims as supporting, contradicting or context evidence. **Sources are never fabricated.**
3. **Verify** — the verification worker decides each claim's status from evidence quality, independence and freshness. High-risk claims go to human review. You finalize an immutable snapshot.
4. **Script** — allowed only when the gate passes. Scripts are structured scenes that cite verified claim ids, versioned per language (any of 90+ languages, e.g. English, Nepali, Hindi, Spanish).
5. **Render** — ElevenLabs narration, your own photos/clips (placed on scenes in order, editable per scene) or stock visuals, and FFmpeg template motion produce a 1080×1920 30 fps H.264/AAC MP4. Each render is checked technically and stored as an immutable revision.
6. **Approve, export and publish** — approval binds to one revision and its checksum. Export (MP4 download + ready caption with per-platform hashtag suggestions) and publishing both require that approval; publishing also needs an explicit confirmation and is idempotent per destination. Each platform is set up once from the **Social accounts** page (it shows the steps and the redirect URL, and stores your app keys encrypted). **Channels** group one brand's YouTube, Instagram and TikTok accounts (for example "motoupdates"); you can have several, and the Post step lets you pick a channel (or a single account) and posts to each of its accounts.

## Copyright safety

What goes into a video, and why none of it is someone else's work:

- **Pictures:** your own uploads (you confirm you hold the rights), public domain photos (CC0 / Public Domain Mark only, from curated collections such as museums, Wikimedia Commons, iNaturalist and StockSnap; Flickr's self-labelled uploads are excluded and the licence is re-checked on the live record before download), or animated backgrounds the app draws itself. Auto mode and the scene editor's "Free photo" button use public domain only. Each scene in the editor shows where its picture comes from.
- **Words:** facts are checked against sources, but the script is written fresh. Sources keep fingerprints of their wording (not the text); a script that repeats 10+ words in a row from one is rewritten once, and refused if it still copies.
- **Other creators:** YouTube, TikTok, Instagram, Facebook, X, Vimeo, Reddit and similar platforms are never used as sources or media (search results, manual evidence links and upload source links from them are refused).
- **Sound:** narration only; no music is added.
- **Voice:** ElevenLabs grants commercial use on its paid plans; its free plan is non-commercial and needs a credit. Check your plan before monetising.
- **Made by the app:** thumbnails are frames of your own video; fonts are Noto (SIL Open Font License); FFmpeg renders locally.


## Editing auto videos, timing and scale
- **Auto mode is a starting point.** Open any step and change it. Saving an edited script or finishing the fact check makes auto mode continue from there (new voice, video and review).
- **Scene editor.** Each scene has *Matching photos*: your own media ranked by its tags, plus public domain photos that match the scene. The full library is under *All my media*.
- **Timing.** The scenes must add up to the video's length (±10 %, at least ±1.5 s). Each scene must be at least 1.5 s long, and long enough for its words. Clips shorter than their scene loop; longer ones are trimmed. *Fit to N s* fixes the total. Render stays off while there are timing errors, and the API checks the same rules.
- **Transitions in auto mode.** Fades between scenes. Hard cuts where a scene is under 2.5 s or the script asks for a cut.
- **Delete a video.** Use *Delete* on My videos or on the video page. This removes its research, scripts, every render (MP4, captions, voice, thumbnail) and its posting records. Library photos and clips stay, and so do posts already live on a platform.
- **Many requests.** Calls to the writing AI, ElevenLabs and Openverse are limited per process (`AI_MAX_CONCURRENT`, `VOICE_MAX_CONCURRENT`, `STOCK_MAX_CONCURRENT`) and retried politely on 429/503. When the API runs as several instances, set `RATE_LIMIT_STORE=redis` so request limits are shared.

## Repository layout

```
deploy/                 self-hosted production compose + Caddyfile
apps/
  web/                  Next.js App Router UI (Tailwind, TanStack Query, Zustand, RHF + Zod)
  api/                  NestJS REST API at /api/v1 — auth, owner scoping, verification gate
  content-worker/       classify, research, script generation
  verification-worker/  evidence evaluation and claim decisions
  video-worker/         narration, visuals, FFmpeg rendering, media validation
  publishing-worker/    OAuth refresh, reconcile, upload, polling
packages/
  shared-types  validation  api-client  database (Prisma)  queue (BullMQ)  storage (S3)
  ai-core  research-core  verification-core  video-core  publishing-core
  config  logger  eslint-config  typescript-config
```

## Quick start

Requirements: Node 22+, pnpm 9, Docker, and FFmpeg (only if you run the video worker outside Docker).

```bash
cp .env.example .env              # the one place for keys; then set ADMIN_PASSWORD and secrets
pnpm install
pnpm infra:up                     # PostgreSQL, Redis, MinIO (+ bucket)
pnpm db:generate
pnpm db:migrate                   # applies committed migrations
pnpm build
pnpm db:seed                      # your login + default rules and audience profiles
pnpm dev                          # web :3000, api :4000, all workers
```

Open http://localhost:3000 and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.

**Writing (facts, scripts):** set `OPENAI_API_KEY` to use ChatGPT (paid), or `GEMINI_API_KEY` for Gemini's free tier (`gemini-3.5-flash-lite` by default); OpenAI wins when both are set. **Voice-over:** `ELEVENLABS_API_KEY` (free plan available); narration uses ElevenLabs `eleven_v4`, natural voices in 90+ languages, and videos can be made in any of them. With no keys, built-in demo providers run the whole pipeline and videos are silent. **Fact-check sources:** the writing AI suggests pages for each fact; the app opens every page and only pages that load are judged (from their real text), so a model's memory never verifies anything. Wikipedia is the fallback once `WIKIPEDIA_USER_AGENT` is set. Sources are never invented: with no search available, add evidence by hand in the fact-check step. **Free stock images** (Openverse, no key) are searchable from the Media Library; only licences that allow commercial use are offered, and required credits are added to the publish description.

To run everything in containers instead: `docker compose --profile app up -d --build`.

**Malware scanning (optional):** `docker compose --profile scan up -d clamav` and `MALWARE_SCAN=clamav`; uploads are usable only after ClamAV finds them clean.

**Configuration:** every key lives in the root `.env`, which all apps, workers, Prisma and the web server load by themselves; `.env.example` holds only the keys you normally set, and [docs/configuration.md](docs/configuration.md) lists every optional setting with its default.

**Hosted (Vercel + Render):** the frontend deploys to Vercel (`apps/web/vercel.json`) and the backend to Render from `render.yaml` (API, 4 workers, Postgres, Key Value); see [docs/deploy-vercel-render.md](docs/deploy-vercel-render.md).

**Self-hosting on one server:** `deploy/compose.prod.yml` runs the whole stack behind Caddy (automatic HTTPS, private networks, private bucket via signed URLs). Copy `deploy/.env.prod.example` to `deploy/.env.prod`, fill it in, then follow [Self-hosted deployment](docs/runbooks.md#self-hosted-deployment-docker-compose-free-tools).

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run every app in watch mode |
| `pnpm build` / `pnpm build:affected` | Build everything, or only what changed |
| `pnpm lint` · `pnpm typecheck` · `pnpm test` | Quality gates (also run in CI) |
| `pnpm format` | Prettier |
| `pnpm db:migrate` · `pnpm db:seed` | Database migrations / seed |

## Security model (short version)

- HTTP-only `SameSite=strict` cookies, CSRF header check, rate-limited login
- Server-side sessions: single-use refresh tokens (only an HMAC is stored), reuse of an old token revokes the session, logout revokes server-side, and access tokens stop working with their session
- Every query is owner-scoped; another owner's ids behave exactly like missing ones
- Provider and social tokens are encrypted with AES-256-GCM, never logged, and never put in queue payloads
- Uploads are allow-listed by MIME type, re-checked by magic bytes, kept in private buckets and served by signed URL
- Web retrieval blocks private, loopback and metadata addresses on every redirect
- User prompts and web content are fenced as untrusted input

**Media rights:** nothing in a video may be claimable. Only the owner's uploads, public domain photos (CC0 / Public Domain Mark from curated collections), moving shots made from them, and checked AI pictures and clips are used; see [docs/media-rights.md](docs/media-rights.md).

See [docs/runbooks.md](docs/runbooks.md) for operations, [docs/platform-requirements.md](docs/platform-requirements.md) for the YouTube, Instagram and TikTok prerequisites, and [docs/er-diagram.md](docs/er-diagram.md) for the full data model (ER diagrams).
