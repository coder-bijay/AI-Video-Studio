# Phase 19: Social channels per project

**Status:** Done · **Branch:** `feature/phase-19-project-social-accounts` · **Depends on:** 11, 15

Each project now has its own social channels. For example, **Kids Science** posts to its own YouTube,
Instagram and TikTok accounts, while another project posts to different ones. An account can also be
shared by several projects. The setup guide for the platforms' developer apps is
[`docs/SOCIAL-SETUP.md`](../SOCIAL-SETUP.md).

## Tasks

- [x] **P19-DB-01** New `ProjectSocialAccount` link (project ↔ account, with a per-project "pre-select"
      flag). The OAuth state remembers which project started the connection. The migration links every
      existing account to every project of the same owner, so nothing stops working.
- [x] **P19-BE-01** `POST /social-accounts/:platform/connect` takes an optional `projectId`. After
      consent the account is linked to that project, and pre-selected if it is the project's first
      account on that platform. Archived or unknown projects are refused (409 / 404).
- [x] **P19-BE-02** `GET /projects/:id/social-accounts`, `PUT /projects/:id/social-accounts/:accountId`
      (link or change pre-select) and `DELETE …` (unlink). Unlinking is refused with
      `ACCOUNT_HAS_PENDING_POSTS` while a post from this project waits on that account.
- [x] **P19-BE-03** Publishing enforces the rule in the API: a video can only go to its project's accounts
      (422 `ACCOUNT_NOT_IN_PROJECT`), for previews and for posts.
- [x] **P19-BE-04** `GET /social-accounts` shows which projects each account posts for;
      `GET /social-accounts/platforms` gives the exact redirect address to register.
- [x] **P19-FE-01** Project settings → **Channels**: linked accounts with status, pre-select, remove,
      connect buttons per platform and "add an account you already connected". After consent you return
      to the project's Channels section.
- [x] **P19-FE-02** The publish panel lists only the project's channels and pre-selects the ticked ones.
- [x] **P19-FE-03** Integrations shows "Posts for: …" per account and a "Developer app setup" panel
      (redirect address, environment variables, link to the guide).
- [x] **P19-DOC-01** `docs/SOCIAL-SETUP.md`: YouTube, Instagram and TikTok app setup, review and quotas,
      per-project flow and a go-live checklist.
- [x] **P19-QA-01** API tests: project-only publishing, linking, pre-select, unlink with pending posts,
      archived projects, other owners' projects. Smoke and edge scripts updated.

## Found while testing

- [x] **P19-BE-05** The autopilot sweep only looked at the 50 oldest open autopilot items. Items waiting
      for a person (at review or verification) never change, so once 50 of them piled up, new items
      were never advanced. The sweep now pages through every open item. Regression test added.
- [x] **P19-FE-04** An account used by many projects showed a very long "also used by" list; it now
      shows a few names and "and N more".

## Acceptance criteria

- Connecting from a project links the account to that project only.
- A video cannot be published to an account that is not linked to its project, whatever the client sends.
- Another user's projects and accounts stay invisible (404).
- Stand-in mode shows a different demo channel per project.
