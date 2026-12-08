# Phase 4 — AI chat and content understanding

| Field           | Value                                                                                         |
| --------------- | --------------------------------------------------------------------------------------------- |
| Branch          | `feature/phase-04-ai-chat-content-understanding`                                              |
| Priority        | P0                                                                                            |
| Epic            | US-EPIC-04 AI Content Understanding                                                           |
| Depends on      | [Phase 2](phase-02-projects-content-items.md), [Phase 3](phase-03-rules-audience-profiles.md) |
| PRD reference   | [PRD](../requirements/PRD.md) §4 steps 1-3, §5.1, §13 Chat                                    |
| Main code areas | apps/web, apps/api, apps/content-worker, packages/ai-core                                     |
| Status          | Done                                                                                          |

**Goal:** Convert any natural-language request into a structured content request.

## Frontend

- [x] `P04-FE-01` Build project-specific chat and conversation history.
- [x] `P04-FE-02` Support prompt, attachments, language and duration preferences.
- [x] `P04-FE-03` Display detected topic, content type, audience, risk and clarification requests.
- [x] `P04-FE-04` Show job progress through SSE or polling.

## Backend/AI

- [x] `P04-BE-01` Implement Conversation and Message models/APIs.
- [x] `P04-BE-02` Add OpenAI adapter and structured Zod output schemas.
- [x] `P04-BE-03` Classify factual, fictional, mixed, opinion and instructional content.
- [x] `P04-BE-04` Extract topic, entities, audience, language, deliverables and risk signals.

## QA

- [x] `P04-QA-01` Test automotive, animals, education, science, history and fictional prompts.
- [x] `P04-QA-02` Test ambiguous prompts and missing required information.
- [x] `P04-QA-03` Treat user/retrieved text as untrusted input.

## Acceptance criteria

- [x] AC-04.1: User can chat inside a project.
- [x] AC-04.2: System returns validated structured intent.
- [x] AC-04.3: Critical ambiguity triggers clarification.
- [x] AC-04.4: Conversation history is project-scoped.

## Definition of done

See [Definition of done](README.md#definition-of-done-every-feature).

## Implementation notes

- `packages/ai-core`: `contentIntentSchema` (strict, all fields required), `buildUnderstandingPrompt`, `understandContent`,
  `OpenAiAdapter` (Responses API, strict JSON schema, Zod re-validation, safe error messages, no key or body in errors),
  `MockLlmAdapter` and a keyless heuristic analyser for tests and local development.
- Untrusted input: the system prompt is fixed. All user and attachment text is JSON-encoded with `<` and `>` escaped
  inside a single delimited block, and invisible control characters are stripped. After the model, `finalizeIntent`
  applies a keyword risk floor, forces `factualClaimsExpected` for non-fiction, applies explicit preferences, and
  forces clarification when there is no topic. A model that follows an injected instruction still cannot lower the risk.
- API: `POST /projects/:id/conversations`, `GET /projects/:id/conversations`, `GET /conversations/:id`,
  `POST /conversations/:id/messages` (202 + job), `POST .../messages/:messageId/retry`,
  `POST .../messages/:messageId/content-item`, `GET /jobs/:id/events` (SSE). One analysis per conversation at a time
  (`409 ANALYSIS_IN_PROGRESS`). Queue payloads carry ids only.
- Worker `content.understand`: idempotent (one reply per message, enforced by a unique `replyToId`), honours
  cancellation, keeps the job running between retryable attempts and fails on the last one, and refines the linked
  content item.
- Web: `/projects/[id]/chat`, with a conversation list, composer (language, length, up to 3 text attachments), live
  progress over SSE with polling fallback, and an intent card with a "Create content item" action.

### Known follow-ups

- After a page reload, the "Create content item" button shows again for an intent that was already turned into an
  item. Store the created item id on the reply (Phase 13 polish).
- Images and PDFs as attachments are not supported yet (text files only).
