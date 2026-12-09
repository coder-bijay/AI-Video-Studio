# Connecting YouTube, Instagram and TikTok

This guide covers everything needed before real accounts can be connected, and how each project
gets its own channels. The code is ready. What is left is registering an app with each platform,
which only the owner of the business can do.

> **Check the platforms' current docs as you go.** This guide was written from their public
> documentation without a registered app. Consoles, review rules and limits change often. If a step
> differs, follow the platform and update this file and `packages/publishing-core/src/platforms.ts`.

## 1. Before you start (all platforms)

| Need                     | Why                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------- |
| A public HTTPS address   | `WEB_URL`, for example `https://studio.example.com`. Instagram and TikTok refuse non-HTTPS redirects.   |
| `ENCRYPTION_KEY`         | Encrypts account tokens at rest. Generate with `openssl rand -base64 32`; keep it in your secret store. |
| `SOCIAL_PROVIDER_MODE`   | `live` in production (`mock` is refused there).                                                         |
| Privacy policy and terms | Public pages. All three platforms ask for both during review (open question 18).                        |
| Public video links       | Instagram downloads the video from a link: storage must be reachable from the internet (see section 4). |
| An app icon and a demo   | App review asks for a logo and a screen recording of connecting and posting.                            |

**The easy way (Phase 24):** sign in as the admin, open **Integrations**, and under each platform
paste the app's client ID and secret into **App keys**. They are stored encrypted with
`ENCRYPTION_KEY`, and the API and publishing worker use them within half a minute, with no restart.
The admin is every email in `ADMIN_EMAILS` (comma-separated), or, when that is empty, the first
account created.

**Or with environment variables:** set the platform keys below on **both the API and the publishing
worker**, then restart them. Keys in the environment take priority over keys saved in the app. The
Integrations page shows each platform as "set up" once its keys and `ENCRYPTION_KEY` are present, and
lists the exact redirect address to register.

The redirect address for each platform is:

```text
<WEB_URL>/integrations/callback/youtube
<WEB_URL>/integrations/callback/instagram
<WEB_URL>/integrations/callback/tiktok
```

It must match exactly in the developer console (scheme, host, path, no trailing slash).

## 2. YouTube

1. In the Google Cloud console, create a project and enable **YouTube Data API v3**.
2. Configure the **OAuth consent screen** (External). Add your app name, support email, home page,
   privacy policy and terms. Add the scopes `https://www.googleapis.com/auth/youtube.upload` and
   `https://www.googleapis.com/auth/youtube.readonly`.
3. While the app is in **Testing**, add your Google accounts as test users. Google expires testing
   refresh tokens after about a week, so reconnecting is expected until the app is published and
   verified.
4. Under **Credentials**, create an **OAuth client ID** of type **Web application** and add the
   YouTube redirect address as an authorised redirect URI.
5. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
6. Publish the consent screen and request **Google verification** for the YouTube scopes.
7. Apply for the **YouTube API Services audit**. Until it passes, videos uploaded through the API
   are locked to private. The default quota is 10,000 units a day, and one upload costs about
   1,600 units (about six uploads a day); the audit form is also where you ask for more.

Each channel is connected by signing in with the Google account that owns or manages it. For brand
channels, Google asks which channel to use during consent.

## 3. Instagram

1. Each Instagram account must be **professional** (Business or Creator). Change this in the
   Instagram app settings.
2. In Meta for Developers, create an app of type **Business** and add the **Instagram** product,
   choosing **API setup with Instagram login**.
3. Under **Set up Instagram business login**, add the Instagram redirect address. Copy the
   **Instagram app ID** and **Instagram app secret** into `INSTAGRAM_CLIENT_ID` and
   `INSTAGRAM_CLIENT_SECRET`.
4. Permissions used: `instagram_business_basic` and `instagram_business_content_publish`.
5. In development mode, only accounts added as **Instagram testers** under the app's roles can
   connect. To connect any account, complete **Business verification** and **App Review** for
   advanced access to both permissions.
6. Instagram limits how many posts an account can publish through the API in 24 hours. The
   Integrations page shows the current count when you check an account.

## 4. Storage for Instagram

Instagram fetches the video from a link, so the storage bucket must serve signed links that the
internet can reach. With AWS S3, Cloudflare R2 or another public S3 service this works without extra
settings. With a private MinIO, put it behind a public HTTPS host and set `S3_PUBLIC_ENDPOINT` to
that host. Links are signed and expire; the bucket itself stays private.

## 5. TikTok

1. On TikTok for Developers, create an app and add **Login Kit** and the **Content Posting API**
   (turn on **Direct Post**).
2. Add the TikTok redirect address under Login Kit. Copy the **client key** and **client secret** into
   `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET`.
3. Scopes used: `user.info.basic` and `video.publish`.
4. Videos are uploaded as files in chunks, so no domain verification for pull-from-URL is needed.
5. Until the app passes TikTok's **audit**, every post is private (only the creator can see it), and
   only a few accounts can connect. Submit for audit with your demo video, privacy policy and terms.
6. TikTok requires showing the account name, choosing privacy each time (no default) and the
   creator's consent before posting. The publish panel already does this.

## 6. Channels per project

Each project has its own channels. For example, **Kids Science** can post to its own YouTube channel,
Instagram and TikTok accounts, while **Bike Reviews** posts to different ones.

- **Connect from the project.** Open the project, then **Settings → Channels → Connect YouTube**
  (or Instagram, TikTok). Sign in with that project's account. It comes back linked to that project,
  and pre-selected if it is the project's first account on that platform.
- **Share an account.** Under "Add an account you already connected", add an account that another
  project already uses. One account can serve several projects.
- **Pre-select.** Ticked channels start selected in the publish panel. You can still untick them.
- **Remove.** Removing a channel stops this project posting to it; the account stays connected for
  other projects. It is refused while a post from this project is still waiting on that account:
  cancel the post first.
- **The rule is enforced by the API.** Publishing a video to an account not linked to its project
  fails with `ACCOUNT_NOT_IN_PROJECT`, whatever the client sends.
- **Health, reconnecting and disconnecting** stay on the Integrations page, which also shows which
  projects each account posts for. Disconnecting deletes the tokens everywhere. Reconnecting the same
  account restores its project links.

When this feature was added, every existing account was linked to every existing project, so nothing
stopped working. Remove the ones a project should not use.

## 7. Try it without real accounts

With `SOCIAL_PROVIDER_MODE=mock` (development only) and any `ENCRYPTION_KEY`, the connect buttons
create stand-in accounts and nothing is posted. Connecting from a project creates a stand-in channel
named after it (for example "Demo Channel kidsscience"), so you can see different channels per
project.

## 8. Go-live checklist

- [ ] `WEB_URL` is the public HTTPS address; `ENCRYPTION_KEY` is set and backed up.
- [ ] Privacy policy and terms pages are live.
- [ ] YouTube: API enabled, consent screen, OAuth client with the redirect, keys set, verification
      and audit requested.
- [ ] Instagram: professional accounts, Meta app with Instagram login, redirect, keys set, testers
      added, business verification and App Review requested.
- [ ] TikTok: app with Login Kit and Direct Post, redirect, keys set, audit requested.
- [ ] Storage links reachable from the internet (Instagram).
- [ ] API and publishing worker restarted; the Integrations page shows all three as set up.
- [ ] Each project's channels connected under Settings → Channels.
- [ ] One private test post per platform from the review screen.
