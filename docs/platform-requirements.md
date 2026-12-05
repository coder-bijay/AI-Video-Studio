# Social platform requirements

Verify each of these against the platform's current documentation before enabling it in production (spec §8, §20). Platform rules change often.

## Setting a platform up

Each user does this once per platform on **Social accounts**: the page lists the steps, links the
developer console, shows the exact redirect URL to paste there, and takes the two app keys. Keys are
stored encrypted (`ProviderCredential`, provider `app:<PLATFORM>`, AES-256-GCM with `ENCRYPTION_KEY`)
and the secret is never returned. Keys in `.env` are a server-wide fallback.

Redirect URL: `${WEB_URL}/api/v1/social-accounts/<platform>/callback`. Instagram and TikTok accept
only https, so set those up and connect from the hosted site; YouTube also works on localhost.

## YouTube

- Google Cloud project with **YouTube Data API v3** enabled; OAuth client of type *Web application*
- Consent screen in testing: add your Google account as a test user
- Scopes: `youtube.upload`, `youtube.readonly`
- Videos uploaded by unverified apps are locked to private until the app passes Google's audit
- Quota: an upload costs about 1,600 units against the default 10,000 units per day
- Scheduling: upload as private with `publishAt`
- Child-directed content: set `selfDeclaredMadeForKids` correctly. It is currently `false` and must follow the audience profile before you publish kids' content

## Instagram (Instagram API with Instagram Login)

- Instagram professional account (Business or Creator); no Facebook Page needed
- Meta app with the Instagram product; scopes `instagram_business_basic`, `instagram_business_content_publish`
- Before app review only accounts added as Instagram testers can connect (accept the invite in the Instagram app)
- Reels: create a container from a **publicly reachable** video URL, wait until `FINISHED`, then `media_publish`.
  The worker passes a signed URL on `S3_PUBLIC_ENDPOINT` (or `S3_ENDPOINT`); a local MinIO cannot work
- Tokens: 60-day long-lived token, refreshed with `ig_refresh_token`
- Posts are always public; scheduling isn't available on this path

## TikTok (Content Posting API, direct post)

- Developer app with Login Kit + Content Posting API (Direct Post on); scopes `user.info.basic`, `video.publish`
- Before the audit: sandbox with your account as a target user, and posts can only be `SELF_ONLY` (choose Private)
- The worker reads `creator_info` first, then uploads the file (`FILE_UPLOAD`, one chunk up to 64 MB, else 10 MB chunks)
  and polls `status/fetch` until `PUBLISH_COMPLETE`
- No unlisted posts and no scheduling

## Child-directed content (all platforms)

Before publishing anything for an audience profile under 13, confirm the platform's made-for-kids settings and the privacy obligations in each target jurisdiction (e.g. COPPA in the US).
