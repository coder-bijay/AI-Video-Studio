# Deploy: frontend on Vercel, backend on Render

```
browser ──► Vercel (apps/web, Next.js) ──/api/v1 rewrite──► Render avs-backend ──► Postgres, Key Value
                                                            (API + 4 workers in one container)
browser ──► S3-compatible bucket (signed links for uploads and playback)
```

The browser only talks to the Vercel address, so login cookies stay first-party. Vercel forwards
`/api/v1/*` to the Render backend (`API_INTERNAL_URL`). Both deploy from `main`.

## What runs where

| Piece             | Where                                   | Defined in                                                              |
| ----------------- | --------------------------------------- | ----------------------------------------------------------------------- |
| Web app           | Vercel, root directory `apps/web`       | `apps/web/vercel.json`                                                  |
| API + 4 workers   | Render `avs-backend` (free web service) | `render.yaml`, `deploy/render/*`                                        |
| Database          | Render `avs-db` (free Postgres)         | `render.yaml`                                                           |
| Queues            | Render `avs-redis` (free Key Value)     | `render.yaml`                                                           |
| Files             | Cloudflare R2, Backblaze B2 or S3       | `S3_*` settings (optional: without them files are kept in the database) |
| Always-on workers | optional, paid                          | `deploy/render/render.paid.yaml`                                        |

At start-up `avs-backend` applies the database migrations, creates the first login if it does not
exist, then starts the API and the four workers. If any of them stops, the container stops and
Render restarts it.

**Existing database.** The app keeps its tables in the `uvs` schema of `avs-db`. Tables from an
earlier version of the app stay untouched in `public`; drop them when you no longer need them.

## Providers: free by default, paid when you add a key

| Job                                 | Free (no card)                                                                                                                                                                   | Paid upgrade (used when its key is set)                                                                                                                                                                       |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Understanding, scripts              | Gemini: `GEMINI_API_KEY`                                                                                                                                                         | OpenAI: `OPENAI_API_KEY`; Claude: `ANTHROPIC_API_KEY`                                                                                                                                                         |
| Scene images                        | Original flat-art illustrations drawn in-house (no key)                                                                                                                          | OpenAI images: `IMAGE_PROVIDER_API_KEY`                                                                                                                                                                       |
| Original characters                 | FLUX on Cloudflare: `CLOUDFLARE_*`                                                                                                                                               | (free daily allowance; replaces the illustrations)                                                                                                                                                            |
| Narration                           | espeak-ng (clear but robotic)                                                                                                                                                    | ElevenLabs: `ELEVENLABS_API_KEY`                                                                                                                                                                              |
| Natural Nepali / kids' narration    | Azure AI Speech free tier (F0, 0.5M characters a month): `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION`; with `GEMINI_API_KEY` too, Gemini is the backup                             | —                                                                                                                                                                                                             |
| Natural narration (English, Nepali) | Gemini voices with the same `GEMINI_API_KEY` (free tier: about 10 scenes a day per voice model; `GEMINI_TTS_MODELS` sets the order). Set the key on the API and the video worker | —                                                                                                                                                                                                             |
| AI animation (image-to-video)       | Living-picture clips made on the worker (`MOTION_PROVIDER=free` on the API and video worker; no key)                                                                             | Google video (Gemini Omni Flash, as in Google Vids): `MOTION_PROVIDER=gemini` on the API and video worker, same `GEMINI_API_KEY` with billing on (~$0.07/s at 720p; `GEMINI_VIDEO_RESOLUTION=360p` ~$0.023/s) |

No stock or public domain photos are used (owner rule: original assets only). Without an image
key, each scene gets an original flat-art illustration drawn by the worker itself: a sky, sun or
moon and land shaped for the scene (hills, sea, forest, city, dunes, snow peaks or space), picked
from the scene's words. Nothing is fetched, so every picture is yours. Add the Cloudflare keys for
generated pictures and characters. The old `STOCK_IMAGE_PROVIDER` setting is ignored and can be
deleted.

### Free original characters (Cloudflare Workers AI)

With `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` set, scene pictures are drawn by FLUX.2
[klein] 4B instead of searched: open weights under Apache 2.0, so the pictures are free for
commercial use. The free plan gives 10,000 Neurons a day (about 95 portrait pictures, renewed at
00:00 UTC). To get the values: sign up at cloudflare.com (no card), copy the Account ID from
Workers AI in the dashboard, and create a token under My Profile → API Tokens with the
"Workers AI" template.

Every prompt goes through an originality guard: names of characters, franchises, studios and
channels owned by others (Peppa Pig, Disney, Cocomelon, Chhota Bheem, ...) are removed, and the
model is told to draw an original design with no logos or text. A brief's mascot with such a name
is refused. Kids' videos get a generic 3D cartoon look (`IMAGE_STYLE` changes it). Characters stay
the same across scenes: each character gets one reference picture per run, passed with every
scene, and one seed per project keeps the look across videos.

## 1. Settings on Render (Env Groups → `avs-shared`)

Render generates `JWT_*`, `ENCRYPTION_KEY` and `ADMIN_PASSWORD`. Add or check:

| Setting                                                   | Value                                                                                                                                                          |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WEB_URL`                                                 | your Vercel address, e.g. `https://your-app.vercel.app`                                                                                                        |
| `ADMIN_EMAIL`                                             | your login email (the password is `ADMIN_PASSWORD`)                                                                                                            |
| `GEMINI_API_KEY`, `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` | at least one; with several, a busy one hands over to the next (OpenAI → Gemini → Claude)                                                                       |
| `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`                       | the bucket endpoint (the same value for both with R2)                                                                                                          |
| `S3_REGION`, `S3_BUCKET`                                  | `auto` for R2; your bucket name                                                                                                                                |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY`                          | a key limited to that bucket                                                                                                                                   |
| optional: `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`       | free natural voices: Nepali (Hemkala, Sagar), Nepali kid girl/boy, English kid (Ana). Create a Speech resource on the Free F0 tier; region e.g. `centralindia` |
| optional: `ELEVENLABS_API_KEY`                            | natural voices (paid; wins over Azure unless `VOICE_PROVIDER=azure`)                                                                                           |
| optional: `IMAGE_PROVIDER_API_KEY`                        | AI images (an OpenAI key) instead of stock photos                                                                                                              |
| optional: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | free original pictures and characters (FLUX on Workers AI) instead of stock photos                                                                             |
| optional: Google, Instagram, TikTok keys                  | see [`SOCIAL-SETUP.md`](SOCIAL-SETUP.md)                                                                                                                       |

The bucket needs a CORS rule allowing `GET, PUT, HEAD` from your Vercel address.

Save **`ENCRYPTION_KEY`** in your password manager: connected social accounts cannot be read
without it.

## 2. Vercel

- Root directory `apps/web`. Vercel reads `apps/web/vercel.json`, which installs at the repository
  root with pnpm 10 and builds `@uvs/web` and the packages it uses.
- Environment variable (Production): `API_INTERNAL_URL=https://avs-backend-xxxx.onrender.com`. It is
  read at build time, so redeploy after changing it.
- Node.js 22 (the repository asks for `>=22.12`).

## 3. First login

Open your Vercel address and sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD`. Changing
`ADMIN_PASSWORD` later does not reset an existing login.

### Cannot sign in

The login is created at start-up, from `avs-shared`:

1. Check that `ADMIN_EMAIL` is set. Without it no login exists; the `avs-backend` log says so.
2. The password is Render's generated `ADMIN_PASSWORD`. Copy it from Env Groups → avs-shared
   (click the eye icon); it is not one you chose.
3. To reset the password (the free plan has no shell), set `ADMIN_PASSWORD` to a new value, add
   `ADMIN_RESET_PASSWORD` = `true`, and save to redeploy. When the deploy is live, sign in, then
   delete `ADMIN_RESET_PASSWORD`, or every restart resets the password and signs you out.

## Social sign-in addresses

Register these redirect addresses in each platform's developer app:

```text
https://<your-app>.vercel.app/integrations/callback/youtube
https://<your-app>.vercel.app/integrations/callback/instagram
https://<your-app>.vercel.app/integrations/callback/tiktok
```

They changed from the earlier version (`/api/v1/social-accounts/youtube/callback`).

## Deploying new code to Render

Render's own GitHub auto-deploy stopped firing on 10 Dec 2026, so merges to `main` did not reach
`avs-backend` until someone pressed **Manual Deploy → Deploy latest commit**. The workflow
`.github/workflows/deploy-render-backend.yml` now asks Render to deploy after every green CI run on
`main`. Set it up once: copy **avs-backend → Settings → Deploy Hook** into a GitHub Actions secret
named `RENDER_DEPLOY_HOOK_URL`. Without the secret the workflow only prints a warning. It can also
be started by hand from the Actions tab.

## Limits of the free plan

- `avs-backend` sleeps after 15 idle minutes and takes about a minute to wake. Background jobs
  (rendering, scheduled posts) only run while it is awake.
- One 512 MB instance runs everything with one job at a time per worker. Long or high-resolution
  renders may run out of memory; move to `deploy/render/render.paid.yaml` for real use.
- The free Key Value store is in memory: a restart drops waiting jobs.
- Render deletes free databases 30 days after creation. Upgrade `avs-db` or export the data
  before then.
- Live progress uses server-sent events through the Vercel rewrite; Vercel may close long-held
  connections, after which the page reconnects.
