# Phase 7 — Script Studio and versioning

| Field           | Value                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------- |
| Branch          | `feature/phase-07-script-studio`                                                               |
| Priority        | P0                                                                                             |
| Epic            | US-EPIC-06 Script Studio                                                                       |
| Depends on      | [Phase 3](phase-03-rules-audience-profiles.md), [Phase 6](phase-06-claim-verification-gate.md) |
| PRD reference   | [PRD](../requirements/PRD.md) §6, §14, §12 Script/ScriptVersion                                |
| Main code areas | apps/web, apps/api, apps/content-worker                                                        |
| Status          | Not started                                                                                    |

**Goal:** Generate editable, structured scripts linked to verified claims.

## Frontend

- [ ] `P07-FE-01` Build scene-based script editor.
- [ ] `P07-FE-02` Show hook, narration, text, timing, visual and motion prompts.
- [ ] `P07-FE-03` Add English/Nepali variants and version comparison.
- [ ] `P07-FE-04` Show source/claim links for factual segments.

## Backend/content worker

- [ ] `P07-BE-01` Implement Script and ScriptVersion models.
- [ ] `P07-BE-02` Build deterministic context assembly from safety, global rules, audience, project overrides, template, topic, research snapshot and prompt.
- [ ] `P07-BE-03` Generate schema-validated structured scripts.
- [ ] `P07-BE-04` Attach claim IDs to factual segments.
- [ ] `P07-BE-05` Generate platform titles, descriptions, captions, hashtags and thumbnail text.
- [ ] `P07-BE-06` Store immutable language-specific versions.

## QA

- [ ] `P07-QA-01` Test factual traceability after edits.
- [ ] `P07-QA-02` Test bilingual output and translation consistency.
- [ ] `P07-QA-03` Test regeneration never overwrites earlier versions.

## Acceptance criteria

- [ ] AC-07.1: Factual scripts require valid verification snapshots.
- [ ] AC-07.2: Script contains timed production-ready scenes.
- [ ] AC-07.3: Factual segments retain claim references.
- [ ] AC-07.4: Language variants are separately versioned.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
