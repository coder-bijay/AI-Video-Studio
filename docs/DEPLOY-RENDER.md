# Deploying to Render

The whole stack is described in [`render.yaml`](../render.yaml) (a Render Blueprint): the web app,
the API, four workers, PostgreSQL and Redis. Storage is the one piece Render does not offer; use
Cloudflare R2 (cheapest for video, no download fees), AWS S3 or Backblaze B2.

> Written without access to Render's docs from the build environment. If Render reports an error in
> `render.yaml`, check the field against the [Blueprint spec](https://render.com/docs/blueprint-spec).
> Prices below are approximate: check Render's pricing page.

## What gets created

| Render resource           | Type        | Plan (approx. monthly) | Notes                                         |
| ------------------------- | ----------- | ---------------------- | --------------------------------------------- |
| `uvs-web`                 | web service | starter (~$7)          | the site people open                          |
| `uvs-api`                 | web service | starter (~$7)          | reached by the web app on the private network |
| `uvs-content-worker`      | worker      | starter (~$7)          | understanding, research, scripts              |
| `uvs-verification-worker` | worker      | starter (~$7)          | claim checks                                  |
| `uvs-video-worker`        | worker      | standard (~$25)        | voice, images, FFmpeg rendering               |
| `uvs-publishing-worker`   | worker      | starter (~$7)          | YouTube, Instagram, TikTok                    |
| `uvs-redis`               | Key Value   | starter (~$10)         | queues; eviction off so jobs are never lost   |
| `uvs-db`                  | PostgreSQL  | basic-256mb (~$6)      | enable backups / point-in-time recovery       |

Roughly $75–80 a month before storage and AI usage. Workers have no free plan on Render.

## 1. Before you start

1. **Merge the rebuild into `main`.** Render builds from `main`. The pull request
   `rebuild/release/main-replace → main` makes `main` match `rebuild/develop`; the old `main` is kept
   as `rebuild/main-backup-2026-12-09`.
2. **Storage bucket.** In Cloudflare R2 (or S3), create a private bucket and an access key limited to
   it. Note the endpoint (R2: `https://<account-id>.r2.cloudflarestorage.com`), bucket, key and secret.
   Add a CORS rule allowing `PUT` and `GET` from your web address (uploads go straight from the browser
   with signed links), and a lifecycle rule deleting `tmp/` after one day.
3. **Keys you need in production** (mock providers are refused there): an OpenAI key (scripts,
   understanding and images), an ElevenLabs key (voice). The social keys can wait: see
   [`SOCIAL-SETUP.md`](SOCIAL-SETUP.md).

## 2. Create the Blueprint

1. In Render: **New → Blueprint**, connect GitHub and pick this repository (branch `main`).
2. Render lists the resources above and asks for the values marked `sync: false`:
   - `WEB_URL`: `https://uvs-web.onrender.com` (Render shows the real name; use your own domain
     later).
   - `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`; `S3_PUBLIC_ENDPOINT` only if browsers
     reach storage on another host.
   - `OPENAI_API_KEY`, `IMAGE_PROVIDER_API_KEY` (the same OpenAI key works), `ELEVENLABS_API_KEY`.
   - Social keys: leave empty for now.
3. Apply. Render generates `JWT_*` and `ENCRYPTION_KEY`. **Copy `ENCRYPTION_KEY` into your password
   manager**: without it, connected social accounts cannot be decrypted after a restore.

The first build takes a while (each service builds its own image).

## 3. Create the database tables

The services start before the tables exist. Apply the migrations once from your computer, using the
database's **External Database URL** (Render → `uvs-db` → Connect):

```bash
DATABASE_URL='postgresql://…render.com/universal_video?sslmode=require' pnpm db:deploy
```

From then on, GitHub Actions applies new migrations before each API deploy (step 5).

## 4. Create your login

Open **`uvs-api` → Shell** in Render and run:

```bash
UVS_PASSWORD='a long password' node dist/cli/create-user.js --email you@example.com
```

Then open `WEB_URL` and sign in.

## 5. Let GitHub Actions deploy

Pushes to `main` build each changed service, scan it, apply migrations (API) and then tell Render to
deploy (`autoDeploy` is off so nothing goes out unscanned or before its migration). In GitHub:
**Settings → Environments → `production`** (add yourself as a required reviewer if you like), then add
these secrets:

| Secret                                   | Value                                             |
| ---------------------------------------- | ------------------------------------------------- |
| `DEPLOY_WEBHOOK_URL_WEB`                 | `uvs-web` → Settings → Deploy Hook                |
| `DEPLOY_WEBHOOK_URL_API`                 | `uvs-api` deploy hook                             |
| `DEPLOY_WEBHOOK_URL_CONTENT_WORKER`      | `uvs-content-worker` deploy hook                  |
| `DEPLOY_WEBHOOK_URL_VERIFICATION_WORKER` | `uvs-verification-worker` deploy hook             |
| `DEPLOY_WEBHOOK_URL_VIDEO_WORKER`        | `uvs-video-worker` deploy hook                    |
| `DEPLOY_WEBHOOK_URL_PUBLISHING_WORKER`   | `uvs-publishing-worker` deploy hook               |
| `DATABASE_URL`                           | the External Database URL with `?sslmode=require` |
| `API_HEALTHCHECK_URL`                    | `https://uvs-api.onrender.com/api/v1/health`      |
| `WEB_HEALTHCHECK_URL`                    | `https://uvs-web.onrender.com/api/health`         |

`DEPLOY_WEBHOOK_TOKEN` is not needed for Render (the key is inside the hook URL). Deploy hooks are
secrets: anyone with one can redeploy that service.

A Render deploy hook builds the latest commit of `main`. Rolling back on Render: **Service → Events →
pick an earlier deploy → Rollback** (the workflows' `image_tag` rollback applies to image-based
hosts).

## 6. After it is up

- [ ] Sign in, create a project, make a short fictional video end to end.
- [ ] Turn on database backups (point-in-time recovery) for `uvs-db`.
- [ ] Add your domain to `uvs-web`, then update `WEB_URL` on `uvs-api` and the redirect addresses in
      each social developer app.
- [ ] Connect social accounts per project ([`SOCIAL-SETUP.md`](SOCIAL-SETUP.md)).
- [ ] Optional: a Render cron job or external monitor on the two health URLs.
