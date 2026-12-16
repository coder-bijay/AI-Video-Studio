# 07 · Performance report

Measured on 15 Dec 2026. Local: 4 vCPU Intel Xeon 2.1 GHz, 15 GB RAM, no GPU. All services ran
from their production builds (`node dist/main.js`, Next.js standalone), PostgreSQL 16 and Redis on the
same machine, files kept in Postgres as on live. Live: Vercel (web) + Render free plan (API and all
workers in one container).

## API latency (local, 20 sequential calls each, signed in)

| Endpoint                  | p50  | p95   |
| ------------------------- | ---- | ----- |
| `GET /health`             | 1 ms | 2 ms  |
| `GET /auth/me`            | 4 ms | 4 ms  |
| `GET /projects`           | 5 ms | 6 ms  |
| `GET /dashboard`          | 9 ms | 13 ms |
| `GET /assets?pageSize=50` | 6 ms | 8 ms  |
| `GET /jobs?pageSize=50`   | 5 ms | 6 ms  |

50 concurrent `GET /dashboard`: 0 errors, all answered within 350 ms (p50 333 ms, p95 345 ms).
Source: `PERF-01`, `PERF-02` in `infrastructure/scripts/qa-audit/audit.mjs`.

## Live (from this sandbox, through Vercel → Render)

| Request                           | Time                                                |
| --------------------------------- | --------------------------------------------------- |
| First `GET /api/v1/health/ready`  | **25.2 s** (Render free instance waking from sleep) |
| Next 4 calls                      | 0.29–0.49 s                                         |
| `GET /login` (static, Vercel CDN) | 0.22–0.26 s                                         |

## Rendering (local, 41 successful renders, `startedAt → finishedAt` of the render job)

| Output                  | Renders | Avg video length | Avg render time | Render time / video time |
| ----------------------- | ------- | ---------------- | --------------- | ------------------------ |
| 9:16 480×854            | 8       | 16.5 s           | 7.6 s           | 0.45×                    |
| 9:16 720×1280           | 2       | 37.7 s           | 17.8 s          | 0.47×                    |
| 16:9 1280×720 (+extras) | 8       | 8.8 s            | 8.4 s           | 0.89×                    |
| 9:16 1080×1920          | 23      | 28.4 s           | 25.8 s          | 0.92×                    |

The slowest single render was 40.5 s. The end-to-end smoke test (understanding → research →
verification → script → media → render → approval → publish, plus an autopilot item) took 102–110 s.
Media steps (espeak voice + illustrations + subtitles) averaged 0.9 s per job (max 6.4 s).

Renders run one at a time per worker (`RENDER_WORKER_CONCURRENCY=1`) on their own queue, so short
steps are not held up behind a render. With 3 renders queued at once (scenarios + audit together),
later renders waited up to about 1 minute in the queue: this is queueing, not slow rendering.

## Output sizes

1080×1920: 3.2–5 MB for 20–30 s (about 1.4 Mbit/s); 720p: about 3.4 MB for 38 s; 480p: 0.7–1.4 MB.
Every output was H.264/AAC, `yuv420p`, `+faststart`-friendly MP4 that decoded without errors.

## Storage growth (files kept in Postgres, as on live)

After this audit's ~40 renders and their media: 341 stored files, **152 MB**, database 172 MB in total.
That is about 4 MB per finished 1080p video including its narration, pictures and thumbnails.

## Bottlenecks and risks

| #   | Finding                                                                                                     | Impact                                                                                            | Suggestion                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 1   | Render free plan sleeps after 15 idle minutes; first request 25 s                                           | First page load after a break shows spinners or a timeout                                         | Paid instance, or an uptime ping during working hours                                                       |
| 2   | API and all four workers share one free container (0.1 CPU, 512 MB on Render free)                          | A 1080p render (≈1× real time on 4 local cores) will be many times slower there and slows the API | Render at 720p by default on free hosting, or move the video worker to its own service (`render.paid.yaml`) |
| 3   | Files in the free Postgres (~1 GB): at ~4 MB per video, roughly **200–250 videos** fill it                  | Uploads and renders start failing when the database is full                                       | Add an S3-compatible bucket (Cloudflare R2 has a free tier); files already kept keep working                |
| 4   | Render deletes free databases 30 days after creation (comment in `render.yaml`)                             | **All live data (projects, videos, logins) would be lost**                                        | Upgrade the database or back it up (`infrastructure/scripts/backup-db.sh`) before then                      |
| 5   | Text AI on free Gemini allowances; voice on Gemini TTS is about 10 requests a day per model (one per scene) | A few videos a day before "busy" retries                                                          | Azure Speech F0 (0.5 M characters/month) for voices                                                         |

No memory growth was seen across the ~70 jobs of this run (the worker processes stayed below 400 MB
RSS); a dedicated soak test was not run (NOT TESTED).
