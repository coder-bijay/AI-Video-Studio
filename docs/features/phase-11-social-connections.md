# Phase 11 — Social account integrations

| Field           | Value                                                                |
| --------------- | -------------------------------------------------------------------- |
| Branch          | `feature/phase-11-social-connections`                                |
| Priority        | P1                                                                   |
| Epic            | US-EPIC-10 Social Integrations                                       |
| Depends on      | [Phase 1](phase-01-auth-workspace.md)                                |
| PRD reference   | [PRD](../requirements/PRD.md) §8, §12 SocialAccount, §13 Social, §20 |
| Main code areas | apps/api, apps/publishing-worker, packages/publishing-core           |
| Status          | Not started                                                          |

**Goal:** Securely connect YouTube, Instagram and TikTok accounts.

## Frontend

- [ ] `P11-FE-01` Build connected-account list, status, OAuth connect/callback and disconnect screens.
- [ ] `P11-FE-02` Display platform capabilities and permission requirements.

## Backend

- [ ] `P11-BE-01` Implement SocialAccount model and OAuth state validation.
- [ ] `P11-BE-02` Implement provider-specific OAuth and token refresh adapters.
- [ ] `P11-BE-03` Encrypt tokens; store expiry/scopes/status.
- [ ] `P11-BE-04` Implement account health and capability checks.

## QA/compliance

- [ ] `P11-QA-01` Verify current API requirements, account eligibility, scopes and app review.
- [ ] `P11-QA-02` Test expiry, refresh failure, revocation and disconnect.

## Acceptance criteria

- [ ] AC-11.1: User can connect/disconnect supported accounts.
- [ ] AC-11.2: Tokens encrypted at rest.
- [ ] AC-11.3: Missing permissions are visible.
- [ ] AC-11.4: Platform requirements documented.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
