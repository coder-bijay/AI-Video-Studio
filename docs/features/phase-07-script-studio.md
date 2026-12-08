# Phase 7 — Script Studio and versioning

| Field           | Value                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------- |
| Branch          | `feature/phase-07-script-studio`                                                               |
| Priority        | P0                                                                                             |
| Epic            | US-EPIC-06 Script Studio                                                                       |
| Depends on      | [Phase 3](phase-03-rules-audience-profiles.md), [Phase 6](phase-06-claim-verification-gate.md) |
| PRD reference   | [PRD](../requirements/PRD.md) §6, §14, §12 Script/ScriptVersion                                |
| Main code areas | apps/web, apps/api, apps/content-worker                                                        |
| Status          | Done                                                                                           |

**Goal:** Generate editable, structured scripts linked to verified claims.

## Frontend

- [x] `P07-FE-01` Build scene-based script editor.
- [x] `P07-FE-02` Show hook, narration, text, timing, visual and motion prompts.
- [x] `P07-FE-03` Add English/Nepali variants and version comparison.
- [x] `P07-FE-04` Show source/claim links for factual segments.

## Backend/content worker

- [x] `P07-BE-01` Implement Script and ScriptVersion models.
- [x] `P07-BE-02` Build deterministic context assembly from safety, global rules, audience, project overrides, template, topic, research snapshot and prompt.
- [x] `P07-BE-03` Generate schema-validated structured scripts.
- [x] `P07-BE-04` Attach claim IDs to factual segments.
- [x] `P07-BE-05` Generate platform titles, descriptions, captions, hashtags and thumbnail text.
- [x] `P07-BE-06` Store immutable language-specific versions.

## QA

- [x] `P07-QA-01` Test factual traceability after edits.
- [x] `P07-QA-02` Test bilingual output and translation consistency.
- [x] `P07-QA-03` Test regeneration never overwrites earlier versions.

## Acceptance criteria

- [x] AC-07.1: Factual scripts require valid verification snapshots.
- [x] AC-07.2: Script contains timed production-ready scenes.
- [x] AC-07.3: Factual segments retain claim references.
- [x] AC-07.4: Language variants are separately versioned.

## Implementation notes

- `packages/ai-core/src/scripts`: the strict script schema (scenes with kind, narration, on-screen text, visual and
  motion prompts, transition, duration, `factual` and `claimIds`; platform metadata), deterministic context assembly
  with a content hash, prompts that treat research and instructions as untrusted data, and `generateScript` /
  `translateScript`. Output that cites unknown claims or drifts from the source structure is retried as an
  `LlmError`. The mock provider writes factual scenes by quoting verified claims word for word.
- `packages/verification-core/src/claims/traceability.ts`: `scriptIssues` checks every saved version. Errors:
  a claim not in the verification snapshot, a factual scene with no claim, narration that drifts from its claims
  (English only), or a number no cited claim supports. Safety rules flag disallowed topics and banned phrases.
- Prisma: `Script` (one per content item and language) and `ScriptVersion` (immutable; origin GENERATED /
  TRANSLATED / EDITED, parent version, content hash, frozen context, the snapshot ids it was built from,
  issues, `traceable` and `needsReview`).
- content-worker `content.script`: re-checks that the verification snapshot passed and is still current, uses the
  frozen claims and rules, writes the first language and translates the others. Translations are marked
  `needsReview`; with no translation provider, factual narration stays in the source language and a note says so.
- API: `POST /content-items/:id/scripts/generate` (202, behind `VerificationGateService.assertAllowed`),
  `GET /content-items/:id/scripts`, `GET /scripts/:id/versions`, `GET /script-versions/:id`,
  `PATCH /script-versions/:id` (always creates a new EDITED version; 409 `NO_CHANGE` when nothing changed).
- Web: Script Studio at `/content/:id/script`, with per-language tabs, a version picker, a scene-by-scene editor
  showing claim text and source links for factual scenes, a platform metadata editor, a "save as new version"
  action, issue and review notes, and a side-by-side comparison of two versions.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
