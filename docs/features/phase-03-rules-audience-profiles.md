# Phase 3 — Global settings, rules and audience profiles

| Field           | Value                                                                 |
| --------------- | --------------------------------------------------------------------- |
| Branch          | `feature/phase-03-rules-audience-profiles`                            |
| Priority        | P0                                                                    |
| Epic            | US-EPIC-03 Configuration & Audience                                   |
| Depends on      | [Phase 2](phase-02-projects-content-items.md)                         |
| PRD reference   | [PRD](../requirements/PRD.md) §9 Content Rules/Audience Profiles, §14 |
| Main code areas | apps/web, apps/api, packages/database                                 |
| Status          | Done                                                                  |

**Goal:** Create reusable defaults with safe project-level overrides.

## Frontend

- [x] `P03-FE-01` Build channel/global settings screens.
- [x] `P03-FE-02` Build versioned content rules editor and activation controls.
- [x] `P03-FE-03` Build audience profile CRUD (age range, reading level, tone, visual and safety guidance).
- [x] `P03-FE-04` Show inherited and overridden project settings.

## Backend/data

- [x] `P03-BE-01` Implement ContentRuleSet, ProjectRuleOverride and AudienceProfile models/APIs.
- [x] `P03-BE-02` Implement deterministic precedence and resolved-context snapshots.
- [x] `P03-BE-03` Prevent project overrides from weakening mandatory platform safety/verification policies.

## QA

- [x] `P03-QA-01` Test inheritance, overrides, activation and immutable snapshots.

## Acceptance criteria

- [x] AC-03.1: New projects inherit active global rules.
- [x] AC-03.2: Overrides affect only allowed settings.
- [x] AC-03.3: Audience profiles are versioned and selectable.
- [x] AC-03.4: Past generation context is reproducible.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).

## Implementation notes

- Rules engine: `packages/verification-core/src/rules` (schema, per-field merge strategies, `resolveRules`).
  Layer order: platform → active global rule sets (by activation time) → audience (latest version) → project override.
- Safety and verification fields merge only toward stricter values. A layer that tries to weaken one is
  rejected with 422 (`POLICY_WEAKENING_REJECTED` for rule sets and audiences, `OVERRIDE_WEAKENS_POLICY` for projects),
  and `details` lists each field, the attempted value and the inherited value.
- Under-18 audiences always get `ageAppropriate: true`. Violence is capped at `none` under 13 and at `mild` from 13 to 17.
- Rule set versions, audience versions, project overrides and context snapshots are append-only.
  A snapshot stores the resolved rules, defaults and layer references, plus a sha256 hash of their canonical JSON.
- API: `/settings/global`, `/settings/platform-policy`, `/content-rules[/:id[/versions|/activate|/deactivate]]`,
  `/audience-profiles[/:id[/versions|/restore]]`, `/projects/:id/rule-override`, `/projects/:id/resolved-context`,
  `/projects/:id/context-snapshots`, `/context-snapshots/:id`.
- Web: `/settings`, `/rules`, `/rules/[id]`, `/audiences`, `/audiences/[id]`, `/projects/[id]/rules`, and the
  audience picker in the project form.
