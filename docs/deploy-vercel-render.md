# Deploy: frontend on Vercel, backend on Render

```
browser ──► Vercel (apps/web, Next.js) ──/api/v1 rewrite──► Render avs-api ──► Postgres, Key Value (Redis)
                                                                     ▲
                       Render workers: content, verification, video (FFmpeg), publishing
browser ──► S3-compatible bucket (signed URLs for uploads and playback)
```

The browser only talks to the Vercel domain, so login cookies stay first-party. Vercel
forwards `/api/v1/*` to the Render API (`API_INTERNAL_URL`).

## 0. Before you start
- A Render account and a Vercel account, both connected to this GitHub repo.
- **Object storage.** Render has no S3, so use any S3-compatible bucket, e.g. Cloudflare R2
  or Backblaze B2 (both have free allowances). Create a private bucket and an access key, then
  add a CORS rule that allows `GET, PUT, HEAD` from `https://<your-app>.vercel.app`.
- A free Gemini key: https://aistudio.google.com/apikey

## 1. Backend on Render (Blueprint)
1. Render dashboard → **New → Blueprint** → pick this repo. It reads `render.yaml` and shows
   the services and the monthly cost: API + 4 workers (Render has no free workers; the video
   worker uses 1c-2g for FFmpeg), Postgres `0.1c-256mb`, Key Value on the free plan.
2. Apply. Render generates `JWT_*`, `ENCRYPTION_KEY` and `ADMIN_PASSWORD` in the
   **avs-shared** env group.
3. Open **Env Groups → avs-shared** and add:
   `WEB_URL` (your Vercel URL, step 2), `ADMIN_EMAIL`, `GEMINI_API_KEY` (or `OPENAI_API_KEY`),
   `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT` (same as S3_ENDPOINT), `S3_REGION`, `S3_BUCKET`,
   `S3_ACCESS_KEY`, `S3_SECRET_KEY`; optionally `ELEVENLABS_API_KEY`, `WIKIPEDIA_USER_AGENT`.
   Save and redeploy. YouTube, Instagram and TikTok keys are entered later in the app
   (Social accounts); the redirect URLs it shows use your https Vercel address.
4. Each deploy of `avs-api` first runs the migrations and the idempotent owner seed
   (`preDeployCommand`). Check `https://avs-api-xxxx.onrender.com/api/v1/health` returns `ok`.

## 2. Frontend on Vercel
1. Vercel → **Add New → Project** → this repo. **Root Directory: `apps/web`**. Vercel reads
   `apps/web/vercel.json` (pnpm install at the repo root, then
   `turbo run build --filter=@avs/web...`).
2. Environment variable (Production): `API_INTERNAL_URL=https://avs-api-xxxx.onrender.com`.
   It is read at build time (the rewrite is compiled in), so redeploy after changing it.
3. Deploy, then put the Vercel URL into `WEB_URL` on Render (step 1.3) and redeploy the API
   (CORS and OAuth redirects use it).

## 3. First login
Email = `ADMIN_EMAIL`, password = `ADMIN_PASSWORD` from the avs-shared group. Change the
password in the app afterwards.

**Cannot sign in?** The seed creates the login once and keeps its password afterwards. To set
it to `ADMIN_PASSWORD` again without a shell: add `ADMIN_RESET_PASSWORD=true` to avs-shared,
redeploy `avs-backend`, sign in, then delete the flag (otherwise every restart resets it and
signs you out). Production refuses an `ADMIN_PASSWORD` shorter than 12 characters.

## Notes and limits
- Every key is still one setting in one place per host: the **avs-shared** group on Render,
  one variable on Vercel. Locally it remains the root `.env`.
- YouTube publishing: add `https://<your-app>.vercel.app/api/v1/social-accounts/youtube/callback`
  as an authorized redirect URI on the Google OAuth client.
- Key Value on the free plan is in-memory: a restart drops waiting jobs. Use a paid Key Value
  plan when that matters.
- Live progress uses server-sent events through the Vercel rewrite; Vercel may close long-held
  proxy connections, after which the page reconnects.
- Malware scanning (ClamAV) is off on this setup (`MALWARE_SCAN=off`).
- The Render API image (`deploy/render/api.Dockerfile`) is the normal API image plus the
  Prisma CLI, because Render runs `preDeployCommand` inside the service image.
