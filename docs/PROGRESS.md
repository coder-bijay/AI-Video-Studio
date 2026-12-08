# Progress log

All work is pushed under `rebuild/*` branches; `rebuild/develop` holds every merged phase.
Questions waiting for you: [OPEN-QUESTIONS.md](OPEN-QUESTIONS.md).

## Done

| Phase | What                                                                                                                                                                       | Branch |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 0–8   | Foundation, auth, projects, rules, chat, research, verification gate, scripts, voice/images/assets                                                                         | merged |
| 9     | Video rendering (template, AI animation, hybrid), technical checks, Video Studio                                                                                           | merged |
| 10    | Review & approval bound to the exact revision and checksum; publishing guard; Review page                                                                                  | merged |
| 11    | Social accounts: encrypted tokens, OAuth with PKCE, health checks, Integrations page                                                                                       | merged |
| 12    | Publishing: per-account jobs, idempotency, time-zone scheduling, retries without duplicates, publish panel and history                                                     | merged |
| 13    | Dashboard, notifications bell, usage and estimated cost per project and job, queue and job metrics, dead-letter retry                                                      | merged |
| 14    | Per-service deploys with rollback, security scans, route security sweep, backups and a tested restore, retention, key rotation, smoke test, runbooks                       | merged |
| 15    | Six video types, original music, effects and shades, SRT downloads, autopilot to review, video-type wizard and brief editing ([details](features/phase-15-video-modes.md)) | merged |

## In progress

- Originality check (your requirement 8: never copy anyone).
- UI pass and complete testing of every flow, automatic and manual.

## Next

- Requirements coverage: every PRD item and every one of your requests mapped to code and tests
  ([REQUIREMENTS-COVERAGE.md](REQUIREMENTS-COVERAGE.md)).

## Suggested new features

These are my suggestions. ✅ means done, 🔨 means being built now, and anything unmarked is waiting
for your go-ahead.

1. ✅ **Background music and sound effects**: original music with ducking under narration, plus
   effects at scene starts (Phase 15).
2. ✅ **SRT export** next to WebVTT (Phase 15). Word-highlight captions are not built yet.
3. **Brand kit** per project: logo watermark, colours, fonts, intro and outro cards.
4. ✅ **Presets per video type**: the six video types with their own writers, music and looks (Phase 15).
5. 🔨 **Originality check**: compare scripts against sources and earlier scripts, and flag long
   verbatim overlaps.
6. ✅ **Autopilot** (new): script → media → render on its own, stopping at review (Phase 15).
7. **A/B hooks**: generate 2–3 hook variants per script and render short previews.
8. **Multi-format export**: render 9:16, 1:1 and 16:9 from one timeline in one click.
9. **Content calendar**: a scheduled-posts calendar across platforms.
10. **Post-publish analytics**: views and likes pulled back from each platform.
11. **Team roles** (editor, reviewer, publisher) with approval by a different person than the editor.
