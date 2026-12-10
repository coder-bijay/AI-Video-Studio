# Phase 24 — Full test pass (10 Dec 2026)

A check of every feature, one by one, against the local stack: the API, the four workers,
PostgreSQL, Redis and S3-compatible storage. Providers ran **offline**: the built-in script writer,
espeak narration, generated pictures and synthesized music. Publishing used the mock social adapter
(`SOCIAL_PROVIDER_MODE=mock`). No paid API was called.

## Results

| Pass | What it covers                                                                                                                           | Result                      |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| A    | The 8 requirement scenarios (idea, name, knowledge, exact script, script + images, content only, kids, photos, product), auto and manual | 257/257                     |
| B    | Edge cases: prompt injection, the gate, copied text, other users, bad input, Nepali                                                      | 42/42                       |
| C    | Combined features: brand kit, watermark, reference pacing, thumbnail, 3 formats approved together, connect, publish, schedule, reject    | 38/40 + 5/5 (2 test errors) |
| UI   | 20 pages × desktop and phone: no page, console or API errors, no overflow                                                                | 40/40                       |
| UI   | Manual mode by clicking: template → script → "Tell the editor" → media → render → approve → connect → publish                            | 10/10                       |
| Gate | `pnpm turbo run lint typecheck test build` and prettier                                                                                  | 77/77, clean                |

## Found and fixed

- **Narration claimed checked facts when fact-checking was off.** A factual video without
  fact-checking said "Here is what the evidence says…" and "Follow for more short, checked facts."
  It now uses plain wording ("Let's take a look at …", "Follow for more.") unless verified facts are
  used, in English and Nepali.
- **Story goal repeated a verb.** "A cat who wants to learn to swim" became "they wanted to want to
  learn to swim". Fixed.
- **Copied text was not checked when fact-checking was off.** The originality check now uses the
  video's research sources whenever research exists, on generation (content worker) and on edit
  (API). Covered by a worker test and an API test.
- **Phone save bar was see-through.** The sticky save bar in the script studio now has a solid
  background and sits above the scenes.
- **Test scripts:** the scenario and edge scripts now turn fact-checking on for the items that test
  the strict path, since it is off by default since Phase 23.

## Not tested here

- Real platforms (YouTube, TikTok, Instagram, Facebook): no app keys in this environment, and the
  YouTube host is blocked. Publishing was tested end to end through the mock adapter only.
- Paid AI providers (script, voice, image) and AI animation: no keys, and paid calls are not made in
  tests.
