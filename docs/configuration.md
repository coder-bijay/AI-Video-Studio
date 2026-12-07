# Configuration

All keys live in **one file: the repo-root `.env`** (copy `.env.example`). It is loaded
automatically by the API, every worker, the web server (`next.config.mjs`), Prisma
(`pnpm db:migrate`, `db:seed`) and the ops/e2e tools. Variables already set in the real
environment win, so on a host (Render, Vercel, Docker) you set the same names in its
dashboard and no `.env` file is needed.

The schema and defaults are in `packages/config/src/index.ts` (Zod-validated at startup;
errors name the key, never the value). Production refuses to start with the `change-me`
secrets or without `ENCRYPTION_KEY`.

## Required / commonly set
See `.env.example`.

## Optional (defaults shown)

| Key | Default | What it does |
|---|---|---|
| `NODE_ENV` | `development` | `production` enables the secret checks |
| `PORT` | `4000` | API port |
| `API_INTERNAL_URL` | `http://localhost:4000` | where the web server forwards `/api/v1` |
| `LOG_LEVEL` | `info` | `debug` for verbose logs |
| `TRUST_PROXY_HOPS` | `1` | reverse proxies in front of the API |
| `S3_REGION` | `us-east-1` | object storage region |
| `S3_PUBLIC_ENDPOINT` | = `S3_ENDPOINT` | host used in signed URLs given to browsers |
| `AI_PROVIDER` | auto | `openai` / `gemini` / `claude` / `mock`: puts that AI first in the chain (`mock` = demo text, no AI). Auto = the chain order below |
| `AI_PROVIDERS` | `openai,gemini,claude` | Failover chain order. Every AI with a key joins; a call that fails on one (daily limit, no credits, refused key, busy, bad reply) goes to the next, so the flow never stops on one provider. A used-up AI is skipped until its reset (busy: 1 min, no credits/refused key: 1 h, daily limit: until the reset, retired model: 1 day) |
| `AI_STRATEGY` | `failover` | `failover`: always the first ready AI. `balance`: ready AIs take turns (spreads the load over the free allowances) |
| `AI_FAILOVER` | `true` | `false` = only the first AI, no fallback |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | first Google AI Studio model tried |
| `GEMINI_MODELS` | free list | AI Studio models tried in turn with the one `GEMINI_API_KEY` (each free model has its own daily allowance). Default: gemini-3.5-flash-lite, gemini-3.5-flash, gemini-3.1-flash-lite, gemini-3-flash-preview, gemma-4-26b-a4b-it, gemma-4-31b-it |
| `ANTHROPIC_API_KEY` | – | Claude, last in the default chain (console.anthropic.com) |
| `ANTHROPIC_MODEL` | `claude-opus-5-5` | Claude model id |
| `OPENAI_MODEL` | `gpt-4o-mini` | text model id |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | any OpenAI-compatible API (https, or http on localhost) |
| `ELEVENLABS_MODEL` | `eleven_v4` | voice model (90+ languages; `eleven_v3` also covers 70+) |
| `ELEVENLABS_BASE_URL` | ElevenLabs API | proxy / alternative endpoint |
| `SEARCH_PROVIDER` | auto | `ai` / `wikipedia` / `none`; auto = `ai` (the writing AI suggests pages, each is opened and judged; Wikipedia is the fallback when `WIKIPEDIA_USER_AGENT` is set) when OpenAI or Gemini is configured, else wikipedia when `WIKIPEDIA_USER_AGENT` is set, else none |
| `WIKIPEDIA_LANG` | `en` | Wikipedia language |
| `IMAGE_PROVIDER` | auto | AI pictures for auto-mode scenes: `openai` (gpt-image) / `gemini` (Gemini image models) / `none`; auto = the text AI's provider, else whichever key is set. Each picture is made from the topic, the scene and its verified facts, then checked by the AI (shows the topic, agrees with the facts, no text/logos/real people) before use. Needs image access on the key (paid on both); without it, scenes use public domain photos |
| `IMAGE_MODEL` | `gpt-image-1` / `gemini-2.5-flash-image` | image model id |
| `VIDEO_PROVIDER` | auto | AI clips for the first auto-mode scenes, animated from the scene's checked AI picture: `gemini` (Veo) / `openai` (Sora) / `none`; auto = the AI picture provider. A still from each clip gets the same check as a picture; a rejected or failed clip keeps the picture. Paid on both |
| `VIDEO_MODEL` | `veo-3.0-fast-generate-001` / `sora-2` | clip model id |
| `AI_VIDEO_MAX_SCENES` | `2` | most clip attempts per video (cost cap; rejected clips count); `0` = no clips |
| `STOCK_IMAGE_PROVIDER` | `openverse` | free stock images; `none` hides them |
| `OPENVERSE_USER_AGENT`, `OPENVERSE_BASE_URL` | built in | Openverse client settings |
| `INSTAGRAM_CLIENT_ID/SECRET`, `TIKTOK_CLIENT_KEY/SECRET` | empty | Server-wide fallback app keys. Usually left empty: each user enters keys on the Social accounts page (encrypted with `ENCRYPTION_KEY`), which win over these |
| `MALWARE_SCAN` | `off` | `clamav` to scan uploads (`CLAMAV_HOST` `localhost`, `CLAMAV_PORT` `3310`) |
| `AI_MAX_CONCURRENT`, `VOICE_MAX_CONCURRENT`, `STOCK_MAX_CONCURRENT` | 4, 2, 2 | at most this many calls at once to each writing AI model, ElevenLabs and Openverse per process; extra calls wait their turn, and 429/503 answers are retried politely (Retry-After or back-off, up to 20 s) |
| `RATE_LIMIT_STORE` | `memory` | `redis` shares request limits across several API instances (uses `REDIS_URL`; fails open if Redis is down) |
| `*_WORKER_CONCURRENCY` | content 4, verification 2, video 1, publish 2 | jobs per worker; quick steps (understand the idea, script) are picked before long research and renders |
| `FFMPEG_PATH` | `ffmpeg` | FFmpeg binary |
| `FONT_FILE` | empty | one font file for on-screen text; empty = the Noto family for each line's script (needs `fonts-noto-core` + `fonts-noto-cjk`) |
| `BURN_SUBTITLES` | `false` | default for burned-in captions |
| `TEMP_STORAGE_PATH` | `/tmp/universal-video` | render scratch space |
| `METRICS_TOKEN` | empty (endpoint off) | bearer token for `/api/v1/ops/metrics` (≥24 chars in production) |
| `RETENTION_ENABLED` | `false` (dry run) | retention sweep; `RETENTION_*` tune ages |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | empty (off) | OpenTelemetry traces |
| `YOUTUBE_FAKE_BASE_URL` | empty | local e2e only; refused in production |

Test-only variables (`TEST_DATABASE_URL`, `E2E_*`) are described in `docs/runbooks.md`.
