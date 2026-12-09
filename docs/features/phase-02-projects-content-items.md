# Phase 2 — Generic projects and content items

| Field           | Value                                                                       |
| --------------- | --------------------------------------------------------------------------- |
| Branch          | `feature/phase-02-projects-content-items`                                   |
| Priority        | P0                                                                          |
| Epic            | US-EPIC-02 Workspace & Projects                                             |
| Depends on      | [Phase 1](phase-01-auth-workspace.md)                                       |
| PRD reference   | [PRD](../requirements/PRD.md) §2, §3, §12 Project/ContentItem, §13 Projects |
| Main code areas | apps/web, apps/api, packages/database                                       |
| Status          | Not started                                                                 |

**Goal:** Replace motorcycle-first projects with topic-independent project and content-item entities.

## Frontend

- [x] `P02-FE-01` Build project list/create/edit/archive/detail screens.
- [x] `P02-FE-02` Add category, description, audience, language and visual-style settings.
- [x] `P02-FE-03` Build content-item list/create flow inside a project.
- [x] `P02-FE-04` Test sample projects: Cat Facts, Science for Kids and Motorcycle Reviews. _(`pnpm db:seed -- --email …` creates them.)_

## Backend/data

- [x] `P02-BE-01` Create Project and ContentItem Prisma models and migrations.
- [x] `P02-BE-02` Implement project/content CRUD APIs, validation and pagination.
- [x] `P02-BE-03` Keep motorcycle-specific data as optional extension models. _(API only: `/motorcycles`, specs, links to content items. No UI yet.)_

## QA

- [x] `P02-QA-01` Test unrelated categories within one workspace.
- [x] `P02-QA-02` Test archive, ownership, validation and pagination.

## Acceptance criteria

- [x] AC-02.1: Multiple generic projects can be created.
- [x] AC-02.2: Each project can contain multiple content ideas.
- [x] AC-02.3: Generic content does not require motorcycle fields.
- [x] AC-02.4: Motorcycle use cases remain supported.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
