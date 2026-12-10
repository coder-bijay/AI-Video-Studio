# Phase 11 — Social account integrations

| Field           | Value                                                                |
| --------------- | -------------------------------------------------------------------- |
| Branch          | `feature/phase-11-social-connections`                                |
| Priority        | P1                                                                   |
| Epic            | US-EPIC-10 Social Integrations                                       |
| Depends on      | [Phase 1](phase-01-auth-workspace.md)                                |
| PRD reference   | [PRD](../requirements/PRD.md) §8, §12 SocialAccount, §13 Social, §20 |
| Main code areas | apps/api, apps/publishing-worker, packages/publishing-core           |
| Status          | Done (live API check pending)                                        |

**Goal:** Securely connect YouTube, Instagram and TikTok accounts.

## Frontend

- [x] `P11-FE-01` Build connected-account list, status, OAuth connect/callback and disconnect screens.
- [x] `P11-FE-02` Display platform capabilities and permission requirements.

## Backend

- [x] `P11-BE-01` Implement SocialAccount model and OAuth state validation.
- [x] `P11-BE-02` Implement provider-specific OAuth and token refresh adapters. _Built and unit-tested against recorded API shapes; not yet run against real platform accounts._
- [x] `P11-BE-03` Encrypt tokens; store expiry/scopes/status.
- [x] `P11-BE-04` Implement account health and capability checks.

## QA/compliance

- [ ] `P11-QA-01` Verify current API requirements, account eligibility, scopes and app review. _Documented from the platforms' docs in [PLATFORM-REQUIREMENTS.md](../PLATFORM-REQUIREMENTS.md). Still needs someone to register the apps and confirm against the live APIs before launch._
- [x] `P11-QA-02` Test expiry, refresh failure, revocation and disconnect.

## Acceptance criteria

- [x] AC-11.1: User can connect/disconnect supported accounts.
- [x] AC-11.2: Tokens encrypted at rest.
- [x] AC-11.3: Missing permissions are visible.
- [x] AC-11.4: Platform requirements documented.

## Implementation notes

- `packages/publishing-core`: `TokenCipher` (AES-256-GCM, key ids, rotation), PKCE, `PLATFORM_INFO`
  (scopes, capabilities, requirements), adapters for YouTube, Instagram, TikTok and a mock, and
  `accessTokenFor` (decrypts, refreshes near expiry, re-encrypts after rotation).
- Prisma: `SocialAccount` (encrypted tokens, expiry, scopes, status, last check and error) and `OAuthState`
  (hashed, single-use, 10 minutes).
- API: `GET /social-platforms`, `GET /social-accounts`, `POST /projects/:projectId/social-accounts/:platform/connect`
  (accounts are per project since the project-scoped accounts change),
  `POST /social-accounts/:platform/callback`, `POST /social-accounts/:id/check`, `DELETE /social-accounts/:id`.
- Web: `/integrations` (accounts, status, missing permissions, check, reconnect, disconnect with
  confirmation, platform rules) and `/integrations/callback/[platform]`.
- See [PLATFORM-REQUIREMENTS.md](../PLATFORM-REQUIREMENTS.md).

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
