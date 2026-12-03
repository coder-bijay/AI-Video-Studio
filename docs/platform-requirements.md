# Social platform requirements

Verify each of these against the platform's current documentation before enabling it in production (spec §8, §20). Platform rules change often.

## YouTube (implemented)

- Google Cloud project with **YouTube Data API v3** enabled; OAuth client of type *Web application*
- Redirect URI: `${WEB_URL}/api/v1/social-accounts/youtube/callback`
- Scopes: `youtube.upload`, `youtube.readonly`
- Videos uploaded by unverified apps are locked to private until the app passes Google's audit
- Quota: an upload costs about 1,600 units against the default 10,000 units per day
- Scheduling: upload as private with `publishAt`
- Child-directed content: set `selfDeclaredMadeForKids` correctly. It is currently `false` and must follow the audience profile before you publish kids' content

## Instagram (gated)

- Needs an Instagram professional account (Business or Creator) linked to a Facebook Page
- Meta app review for `instagram_content_publish`
- Reels are published by creating a container from a **publicly reachable** video URL, then publishing it. Signed URLs need a long enough expiry
- Scheduling isn't supported through this API path; the publish-now flow only

## TikTok (gated)

- Content Posting API access must be approved
- Apps that haven't passed the audit can only post `SELF_ONLY` (private)
- Direct post vs. upload-to-drafts are separate permissions

## Child-directed content (all platforms)

Before publishing anything for an audience profile under 13, confirm the platform's made-for-kids settings and the privacy obligations in each target jurisdiction (e.g. COPPA in the US).
