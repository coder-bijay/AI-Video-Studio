# Phase 24 — Live run of every kind of input (P24-05)

Run on 9 Dec 2026 against the local stack (API, the four workers, PostgreSQL, Redis, S3-compatible
storage). Providers ran **offline**: the built-in script writer, espeak narration, generated
pictures and synthesized music. No paid API was called. Each item was created through the API with
autopilot on and ran to a finished video. Approving and publishing stay with the person. The items
were marked fictional so they skip the research and verification wait, which needs a person.

| #   | Input                                                            | Mode        | Result           | Length              | Scenes        |
| --- | ---------------------------------------------------------------- | ----------- | ---------------- | ------------------- | ------------- |
| 1   | A single idea ("a cat who keeps a lighthouse lamp burning")      | IDEA        | ready for review | 54.7 s              | 8             |
| 2   | Just a thing's name ("Paper boat")                               | IDEA        | ready for review | 41.2 s              | 7             |
| 3   | A little knowledge ("at sunset light travels through more air…") | BRIEF       | ready for review | 10.5 s → **31.7 s** | 2 → **8**     |
| 4   | A full script, word for word                                     | EXACT_BRIEF | ready for review | 11.7 s              | 3             |
| 5   | Script + steps + the user's images                               | BRIEF       | ready for review | 26.6 s              | 4             |
| 6   | Content only, assets made automatically ("five calm habits - …") | BRIEF       | ready for review | 10.5 s              | 2 → **fixed** |
| 7   | Kids sing-along with an original mascot                          | KIDS_RHYME  | ready for review | 26.1 s              | 4             |
| 8   | The user's photos only                                           | FOOTAGE     | ready for review | 20.9 s              | 5             |
| 9   | Photos cut to an uploaded reference video's rhythm (P24-03)      | FOOTAGE     | ready for review | 14.2 s              | 5             |
| 10  | Product launch with price and link                               | PRODUCT     | ready for review | 26.0 s              | 5             |

## Found and fixed

- **Rows 3 and 6:** a brief whose content was only in the request became a hook and a call to
  action. The script writer now takes the user's content from the request: a list gives one scene
  per item, and a brief with nothing to go on expands the topic like an idea. Re-run after the
  fix: 3 scenes (22.0 s) and 8 scenes (31.7 s), one per habit.
- **Reference frame:** autopilot now renders in the reference's frame (9:16, 16:9, 1:1 or 4:5)
  instead of always the default (P24-03).
- **Deploy:** the API image workflow failed without a `DATABASE_URL` secret even though nothing is
  deployed from it (Render migrates at start-up). It now skips with a warning, and still fails when
  a deploy hook is set.

## Reference run (row 9)

The uploaded reference (four shots: 1.2, 1.5, 1.1 and 1.6 s, 9:16) was measured exactly by the
video worker. The script's scenes took those lengths in order, with hard cuts and music at 124 bpm.
Two narration lines were longer than their shots, so those scenes ran longer; the script's
suggestions say so.
