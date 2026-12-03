# Phase 1 — Authentication and workspace shell

| Field           | Value                                                           |
| --------------- | --------------------------------------------------------------- |
| Branch          | `feature/phase-01-auth-workspace`                               |
| Priority        | P0                                                              |
| Epic            | US-EPIC-02 Workspace & Projects                                 |
| Depends on      | [Phase 0](phase-00-monorepo-foundation.md)                      |
| PRD reference   | [PRD](../requirements/PRD.md) §3, §11 Auth/Users, §13 Auth, §15 |
| Main code areas | apps/web, apps/api, packages/database                           |
| Status          | Not started                                                     |

**Goal:** Secure access to a single personal workspace while enforcing owner scope.

## Frontend

- [x] `P01-FE-01` Build login, session loading, logout and protected routes.
- [x] `P01-FE-02` Create responsive dashboard shell, navigation, loading/empty/error states.

## Backend

- [x] `P01-BE-01` Implement AuthModule and UsersModule.
- [x] `P01-BE-02` Implement login, refresh, logout and current-user APIs.
- [x] `P01-BE-03` Add authentication guards and owner identity context.
- [x] `P01-BE-04` Apply ownerId filtering to every resource service. _(Helpers in `apps/api/src/common/owner-scope.ts`, applied to Jobs; every later resource service must use them.)_

## Security and QA

- [x] `P01-QA-01` Use HTTP-only secure cookies, CSRF protection and safe rotation.
- [x] `P01-QA-02` Test expired sessions, refresh races, logout and unauthorized access.
- [x] `P01-QA-03` Test cross-owner ID access denial.

## Acceptance criteria

- [x] AC-01.1: User can sign in/out and refresh session safely.
- [x] AC-01.2: Protected APIs require authentication.
- [x] AC-01.3: All resources are owner-scoped.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
