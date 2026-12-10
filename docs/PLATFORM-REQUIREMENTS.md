# Social platform requirements (P11-QA-01, AC-11.4)

The rules below come from each platform's public documentation. They are also served by
`GET /api/v1/social-platforms` (from `packages/publishing-core/src/platforms.ts`) and shown on the
Integrations page.

> **Not yet verified against live APIs.** These rules were written from documentation, without a
> registered app. Platforms change scopes, limits and review rules often. Before going live, the team must:
> register each app, confirm the items below in the current docs, and update `platforms.ts` and this file.

|                     | YouTube                                                                            | Instagram                                                              | TikTok                                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| API                 | YouTube Data API v3                                                                | Instagram API with Instagram Login                                     | Content Posting API (Direct Post)                                                                          |
| OAuth               | Google OAuth 2.0, offline access, PKCE                                             | Instagram Login; 60-day long-lived token, refreshed by itself          | TikTok Login Kit v2, PKCE, refresh token                                                                   |
| Scopes              | `youtube.upload`, `youtube.readonly`                                               | `instagram_business_basic`, `instagram_business_content_publish`       | `user.info.basic`, `video.publish`                                                                         |
| Account eligibility | Any channel                                                                        | Professional accounts (Business or Creator) only                       | Any creator, but see audit below                                                                           |
| Review              | Unverified API projects: uploads locked to **private** until the YouTube API audit | Advanced access to the publishing permission needs **Meta App Review** | Until the **TikTok audit**, all posts are private (`SELF_ONLY`)                                            |
| Length used here    | 1 s – 3 min (Shorts)                                                               | 3 s – 15 min (Reels)                                                   | 3 s – 10 min (or the creator's own maximum)                                                                |
| Upload              | Resumable upload of the file                                                       | Instagram downloads from a **public URL** (signed storage URL)         | Chunked file upload                                                                                        |
| Scheduling          | Native (`publishAt`, private until then)                                           | Our worker posts at the time                                           | Our worker posts at the time                                                                               |
| Limits              | Daily API quota (an upload costs a lot of quota)                                   | Posts per 24 h per account through the API                             | Daily posting cap per creator                                                                              |
| Special rules       | Disclose synthetic media; "made for kids" flag                                     | Cover frame offset only                                                | Read creator info before each post; the user picks privacy (no default); show account, caption and consent |

## How connections work here

- `POST /projects/:projectId/social-accounts/:platform/connect` creates a single-use OAuth state, valid
  for 10 minutes and stored only as a SHA-256 hash, plus a PKCE verifier stored encrypted. The state is
  bound to the project. It returns the consent URL.
- The platform redirects to `WEB_URL/integrations/callback/<platform>`. That page posts `code` and `state`
  to the API, which checks that the state belongs to the signed-in user and platform, is unused and has
  not expired, then exchanges the code.
- Tokens are encrypted with AES-256-GCM (`enc:v1:<keyId>:…`). The associated data binds each token to its
  owner, platform and account. `ENCRYPTION_KEY_PREVIOUS` keeps old keys for rotation; a token is
  re-encrypted with the current key the next time it is used.
- Health checks (`POST /social-accounts/:id/check`) refresh tokens that are about to expire and report:
  missing permissions (`NEEDS_PERMISSIONS`), expired access (`EXPIRED`), revoked access (`REVOKED`) or a
  daily cap.
- Disconnecting revokes access at the platform where possible (Google and TikTok; Instagram has no API for
  this) and deletes the tokens.
- Each account belongs to exactly one project. A project connects its own accounts, and other projects
  cannot see or use them; the same channel connected in two projects is two separate connections, each
  with its own tokens. `GET /projects/:id/social-accounts` lists a project's accounts,
  `PATCH /projects/:id/social-accounts/:accountId` sets pre-select, and
  `DELETE /projects/:id/social-accounts/:accountId` disconnects (refused while posts are waiting).
  Publishing refuses accounts that belong to another project (`ACCOUNT_NOT_IN_PROJECT`).
  `GET /social-accounts` is a read-only overview across projects for the Integrations page.
  Step-by-step app setup: `docs/SOCIAL-SETUP.md`.
- `SOCIAL_PROVIDER_MODE=mock` uses stand-in platforms for development and tests. Production refuses it.
