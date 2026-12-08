# Progress log

All work is pushed under `rebuild/*` branches; `rebuild/develop` holds every merged phase.
Questions waiting for you: [OPEN-QUESTIONS.md](OPEN-QUESTIONS.md).

## Done

| Phase | What                                                                                                                                                 | Branch |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 0–8   | Foundation, auth, projects, rules, chat, research, verification gate, scripts, voice/images/assets                                                   | merged |
| 9     | Video rendering (template, AI animation, hybrid), technical checks, Video Studio                                                                     | merged |
| 10    | Review & approval bound to the exact revision and checksum; publishing guard; Review page                                                            | merged |
| 11    | Social accounts: encrypted tokens, OAuth with PKCE, health checks, Integrations page                                                                 | merged |
| 12    | Publishing: per-account jobs, idempotency, time-zone scheduling, retries without duplicates, publish panel and history                               | merged |
| 13    | Dashboard, notifications bell, usage and estimated cost per project and job, queue and job metrics, dead-letter retry                                | merged |
| 14    | Per-service deploys with rollback, security scans, route security sweep, backups and a tested restore, retention, key rotation, smoke test, runbooks | merged |

## In progress

- Video types (see Next).

## Next

- Video types: idea only, full brief (with or without assets), footage to video, kids rhymes, exact
  brief, product videos. All of them get background music, sound effects, an SRT export, hook and CTA,
  and originality checks.
- UI pass and complete testing (automatic and manual flows).

## Suggested new features

These are my suggestions. Ones marked ✅ are being built.

1. ✅ **Background music and sound effects**: an original music bed with ducking under narration, plus
   effects on transitions.
2. ✅ **SRT export** next to WebVTT, and burned-in captions styled as word highlights.
3. ✅ **Brand kit** per project: logo watermark, colours, fonts, intro and outro cards.
4. ✅ **Templates and presets per video type** (explainer, kids rhyme, product showcase, footage montage).
5. ✅ **Originality check**: compare scripts against sources and earlier scripts; flag long verbatim
   overlaps.
6. **A/B hooks**: generate 2–3 hook variants per script and render short previews.
7. **Multi-format export**: render 9:16, 1:1 and 16:9 from one timeline in one click.
8. **Content calendar**: a scheduled-posts calendar across platforms.
9. **Post-publish analytics**: views and likes pulled back from each platform.
10. **Team roles** (editor, reviewer, publisher) with approval by a different person than the editor.
