# Phase 4 — AI chat and content understanding

| Field           | Value                                                                                         |
| --------------- | --------------------------------------------------------------------------------------------- |
| Branch          | `feature/phase-04-ai-chat-content-understanding`                                              |
| Priority        | P0                                                                                            |
| Epic            | US-EPIC-04 AI Content Understanding                                                           |
| Depends on      | [Phase 2](phase-02-projects-content-items.md), [Phase 3](phase-03-rules-audience-profiles.md) |
| PRD reference   | [PRD](../requirements/PRD.md) §4 steps 1-3, §5.1, §13 Chat                                    |
| Main code areas | apps/web, apps/api, apps/content-worker, packages/ai-core                                     |
| Status          | Not started                                                                                   |

**Goal:** Convert any natural-language request into a structured content request.

## Frontend

- [ ] `P04-FE-01` Build project-specific chat and conversation history.
- [ ] `P04-FE-02` Support prompt, attachments, language and duration preferences.
- [ ] `P04-FE-03` Display detected topic, content type, audience, risk and clarification requests.
- [ ] `P04-FE-04` Show job progress through SSE or polling.

## Backend/AI

- [ ] `P04-BE-01` Implement Conversation and Message models/APIs.
- [ ] `P04-BE-02` Add OpenAI adapter and structured Zod output schemas.
- [ ] `P04-BE-03` Classify factual, fictional, mixed, opinion and instructional content.
- [ ] `P04-BE-04` Extract topic, entities, audience, language, deliverables and risk signals.

## QA

- [ ] `P04-QA-01` Test automotive, animals, education, science, history and fictional prompts.
- [ ] `P04-QA-02` Test ambiguous prompts and missing required information.
- [ ] `P04-QA-03` Treat user/retrieved text as untrusted input.

## Acceptance criteria

- [ ] AC-04.1: User can chat inside a project.
- [ ] AC-04.2: System returns validated structured intent.
- [ ] AC-04.3: Critical ambiguity triggers clarification.
- [ ] AC-04.4: Conversation history is project-scoped.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).
