# Scenario scripts (local only)

Live, end-to-end checks of the eight video types you asked for, run against a local stack
(`pnpm dev` or the built services, with mock providers). They are not part of CI: they use SQL to
stand in for web research, which needs outside websites.

**Never run them against production.** They create projects and seed research rows directly.

```bash
export DATABASE_URL=postgresql://postgres:postgres@localhost:5432/universal_video
node infrastructure/scripts/scenarios/scenarios.mjs          # 8 scenarios × automatic and manual
RUNS=auto ONLY=R6-PRODUCT node infrastructure/scripts/scenarios/scenarios.mjs
node infrastructure/scripts/scenarios/edges.mjs              # edge cases
```

`edges.mjs` also needs a second user for the owner-scope checks:

```bash
(cd apps/api && UVS_PASSWORD=other-password-1234 pnpm user:create --email other@example.com)
```

Settings: `UVS_API_URL` (default `http://localhost:4000/api/v1`), `UVS_EMAIL` / `UVS_PASSWORD`
(default demo owner), `UVS_OTHER_EMAIL` / `UVS_OTHER_PASSWORD`. Results are printed and saved as
JSON in the system temp folder. They need `psql`, `curl`, `ffmpeg` and `ffprobe`.

## What they check

| Scenario          | Requirement                         | Main checks                                                              |
| ----------------- | ----------------------------------- | ------------------------------------------------------------------------ |
| R1-IDEA           | 1. Idea only (story)                | classified as fiction, story follows the prompt, full video              |
| R1-IDEA-factual   | 1. Idea only (facts)                | gate blocks, autopilot waits, claims cited after verification            |
| R2-BRIEF+assets   | 2. Brief with assets                | steps in order, your CTA, your images in order                           |
| R2-BRIEF-noassets | 2. Brief without assets             | suggestions for what is missing                                          |
| R3-FOOTAGE        | 3. Footage to video                 | one scene per image, shades, transitions, no file names spoken, music    |
| R4-KIDS           | 4. Kids rhyme with a reference link | your mascot, link never copied, playful music                            |
| R5-EXACT          | 5. Exact brief                      | narration is your script word for word, your CTA on screen, sounds       |
| R6-PRODUCT        | 6. Product video                    | name in hook, every highlight, dated price, link on screen, music        |
| every scenario    | 8. Hook, CTA, sounds, SRT, truth    | hook, CTA, ≥3 scenes, sound effects, music, playable MP4 with audio, SRT |

`edges.mjs` covers bad briefs (missing assets, product or script; duplicate, foreign, deleted or
audio assets; unsafe links; over-long prompts; unknown fields), prompt injection, vague ideas,
Nepali, copied source text, approval and publishing rules, and access by another user.
