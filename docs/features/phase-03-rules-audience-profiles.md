# Phase 3 — Global settings, rules and audience profiles

| Field           | Value                                                                 |
| --------------- | --------------------------------------------------------------------- |
| Branch          | `feature/phase-03-rules-audience-profiles`                            |
| Priority        | P0                                                                    |
| Epic            | US-EPIC-03 Configuration & Audience                                   |
| Depends on      | [Phase 2](phase-02-projects-content-items.md)                         |
| PRD reference   | [PRD](../requirements/PRD.md) §9 Content Rules/Audience Profiles, §14 |
| Main code areas | apps/web, apps/api, packages/database                                 |
| Status          | Not started                                                           |

**Goal:** Create reusable defaults with safe project-level overrides.

## Frontend

- [ ] `P03-FE-01` Build channel/global settings screens.
- [ ] `P03-FE-02` Build versioned content rules editor and activation controls.
- [ ] `P03-FE-03` Build audience profile CRUD (age range, reading level, tone, visual and safety guidance).
- [ ] `P03-FE-04` Show inherited and overridden project settings.

## Backend/data

- [ ] `P03-BE-01` Implement ContentRuleSet, ProjectRuleOverride and AudienceProfile models/APIs.
- [ ] `P03-BE-02` Implement deterministic precedence and resolved-context snapshots.
- [ ] `P03-BE-03` Prevent project overrides from weakening mandatory platform safety/verification policies.

## QA

- [ ] `P03-QA-01` Test inheritance, overrides, activation and immutable snapshots.

## Acceptance criteria

- [ ] AC-03.1: New projects inherit active global rules.
- [ ] AC-03.2: Overrides affect only allowed settings.
- [ ] AC-03.3: Audience profiles are versioned and selectable.
- [ ] AC-03.4: Past generation context is reproducible.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
