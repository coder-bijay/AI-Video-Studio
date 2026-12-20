# Phase 24: Studio upgrade

**Status:** In progress · **Branches:** one `feature/p24-…` branch per item, merged to `main` by pull
request · **Depends on:** 9, 15, 22, 23

The owner's brief of 9 Dec 2026: one place to make and edit any kind of video, from a single idea, a
name, a little knowledge, a full script, a script with assets, content without assets, raw photos and
clips, or a reference video, in automatic or manual mode, ready for YouTube, Shorts, TikTok and
Instagram. Existing features stay as they are; each item adds to them.

## Tasks

- [x] **P24-01 Platform frames.** New sizes the renderer really produces: Instagram feed 4:5
      (1080×1350), 720p and 480p in 9:16 and 16:9. **Made for** in the Video Studio: tick YouTube,
      Shorts, TikTok, Reels, Stories, Instagram feed or Facebook, and the main frame and extra frames
      are set so one render, approved once, covers every platform (`PLATFORM_TARGETS`,
      `formatsForPlatforms`).
- [x] **P24-02 Social app keys in the admin UI.** An admin (`ADMIN_EMAILS`, or the first account)
      pastes each platform's client ID and secret under **App keys** on the Integrations page, with
      the redirect address to copy and a link to the developer console. The secret is encrypted with
      `ENCRYPTION_KEY` (bound to its platform) and never sent back; the API and publishing worker
      pick the keys up within 30 s without a restart (`SocialAdapterRegistry`). Keys in the
      environment still take priority.
- [x] **P24-03 Reference-based editing.** Upload a reference video: its length, frame, cuts and scene
      lengths are measured with FFmpeg, and a new video is cut from your own photos and clips to the
      same rhythm. The reference footage is never reused.
      Every uploaded video is measured by the video worker (`video.analyse`): its true length and
      size, and its cut rhythm in `metadata.rhythm`. The brief's `reference.assetId` picks one; the
      script step then re-times scenes to its shot lengths, cuts hard or fades by its pace, and
      leans the music tempo the same way. Autopilot renders in the reference's frame (9:16, 16:9,
      1:1 or 4:5). Narration is never cut short; a suggestion says when a
      line outlasts its shot.
- [x] **P24-04 Timeline editing.** Scenes on a timeline: move, duplicate, delete, add, change
      lengths, transitions and visuals, undo and redo; saved as a new script version.
      The script editor shows the scenes as a strip sized by length (click one to jump to it).
      Each scene has move up and down, duplicate, add after, delete, and "Use my media" to show one
      of your own images or clips (or go back to a generated picture). Undo and redo cover every
      change (Ctrl+Z, Ctrl+Shift+Z); typing in one field is one step. Saving still adds a new
      version, re-checked like any edit; the old one is never changed.
      **Quick edits** (Tighter, Faster pace, Calmer, No music) rewrite timing, transitions and music
      in one click, never the words, and undo like any other change.
      **Tell the editor** takes plain instructions ("delete the last scene, make scene 1 6 seconds
      and use fades") and applies them in order as one undo step: scenes, lengths, order,
      transitions, music, looks, sounds, on-screen text and title. It is rule-based, so it never
      invents words; an instruction it cannot follow is explained and nothing is changed.
- [x] **P24-05 Every kind of input, end to end.** Videos made live from each kind of input; bugs
      found are fixed. Results and fixes: [phase-24-live-run.md](phase-24-live-run.md).
- [x] **P24-06 Designed thumbnails.** Each render also makes a thumbnail: a clean frame from the
      first point of the video (before any text is burned in), a little more contrast and colour,
      and the script's thumbnail text as a large outlined headline. It is the main revision's
      default YouTube thumbnail (an image picked when publishing still wins; extra formats keep
      their poster), and is shown on the video page. A failure here never fails the render.
- [x] **P24-07 Templates library.** Eight ready-made starting points on the new-item form (how-to
      in steps, top 5 list, quick explainer, bedtime story, kids sing-along, announcement, product
      launch, photo memories). One click fills the mode, title, prompt and brief with an example to
      edit; nothing is made until the item is added.
- [x] **P24-08 Brand kit.** Project settings hold an accent colour (title, end card and thumbnail
      headline), a caption style (white with an outline, white on a dark box, or the accent
      colour) and an optional end card over the last seconds. Each new render freezes the kit into
      its revision (autopilot too); videos already made keep their look. A kit that no longer
      reads renders the plain look instead of failing.
- [x] **P24-09 Content package.** One document per script version with everything needed to make and
      post the video: learning goals, hooks, a timed scene table, image and motion prompts, music and
      effect cues, title, description (with chapters when the video is long enough), caption,
      hashtags, thumbnail text and the sources of facts that are still verified. **Download content
      package** in the script editor (`GET /script-versions/:id/package.md`). Edit the script and the
      package changes with it. Learning goals are a new script field, written by the AI and never
      spoken. Script versions saved before a field existed now open with its default.
- [x] **P24-10 Best part of a clip.** An uploaded clip longer than its scene no longer always starts
      at its first second. The render measures the clip with FFmpeg (light, sharpness, movement) and
      starts at the best stretch; the opening is kept unless another part is clearly better. A clip
      used in several scenes shows a different part each time when it is long enough. **Start at** on
      a scene with your own clip sets the start by hand (`clipStartSec`). A clip that cannot be
      measured plays from its chosen start or its beginning, and never fails the render. A clip scene is held for
      12 s at most unless its narration or the asked length needs more, so the AI never loops a clip.
- [x] **P24-11 Long videos.** Up to ten minutes and 60 scenes (`MAX_SCENES`, was 30).
      **Length:** a length written in the request ("a 5-minute video", "about 45 seconds") is used
      when the length field is empty; times that belong to the topic ("boil for 10 minutes") are
      not. The writer gets a word and scene count, and a thin draft is asked once for more. Not when
      that would need more verified facts: then the suggestions say the video is shorter.
      **Chapters:** scripts from two minutes up carry chapter titles, editable per scene; they go
      into the content package and, at the rendered times, into the YouTube description.
      **Time:** the AI gets up to four minutes for a long script (45 s per provider otherwise).
      **Memory:** scenes are joined one piece at a time (`joinClips`), so at most two clips are open
      however long the video is. Before, FFmpeg opened every clip at once: 1.3 GB for 4 scenes at
      1080×1920 in the production image, which a 512 MB server kills. Now 38 scenes (295 s) join
      inside a 512 MB container. Small containers also encode with one thread (`encoderThreads`).
- [x] **P24-12 A video a day.** An Auto video can have a **Start on** time (`brief.startAt`):
      autopilot leaves it alone until then, so a list of topics added once runs one a day. **Continue
      now** starts one sooner. Planned videos missed while the server was down start when it is back.
      Approval and posting stay with the person. The free Render service also visits its own address
      every 10 minutes (`KEEP_WARM=false` turns it off): the GitHub keep-warm job really ran only
      every 3–6 hours, so the server slept in the middle of renders. The month of children's topics
      is in [`docs/kids-daily-topics.md`](../kids-daily-topics.md).

## Tests

- P24-01: `packages/validation/src/platforms.test.ts` (fewest frames for the chosen platforms, every
  platform at once is a valid render, every preset labelled and with even sides).
- P24-02: `packages/publishing-core/src/app-credentials.test.ts` (environment wins, a secret opens
  only for its platform, refresh and invalidate, database outage) and
  `apps/api/test/app-credentials.e2e-spec.ts` (admin only, secret never returned or stored in
  plain text, bad input refused).
- P24-03: `packages/video-core/src/render/analyse.test.ts` (cuts found in a real three-shot video,
  shot and pace maths), `apps/video-worker/src/handlers/analyse.test.ts` (rhythm, length and size
  stored; unreadable file marked failed; other owners skipped),
  `packages/ai-core/src/scripts/rhythm.test.ts`, `apps/content-worker/src/handlers/script.test.ts`
  (footage scenes follow the reference's shots; the reference is never placed in the video),
  `apps/api/test/assets.e2e-spec.ts` and `apps/api/test/video-modes.e2e-spec.ts` (upload queues the
  analysis; only the owner's own ready video can be a reference).
- P24-04: `apps/web/src/features/scripts/timeline.test.ts` (move, duplicate, add and delete within
  the script's limits, lengths kept between 1 and 120 s, undo and redo, typing merged into one
  step); checked in a browser (duplicate, delete, move, two undos and a redo give the expected
  scenes, with no page errors).
- Quick edits: `apps/web/src/features/scripts/quick-edits.test.ts` (valid scripts, no spoken word
  changed, lengths and tempo stay in their limits however often an edit is applied).
- Tell the editor: `apps/web/src/features/scripts/copilot.test.ts` (every example works, scene
  numbers and words, swaps, several steps in order, user's text kept as typed, unknown or
  impossible instructions explained with nothing half-applied); checked in a browser (an unclear
  instruction explained; three steps applied; one undo restores all three; no page errors).
- P24-06: `packages/video-core/src/render/thumbnail.test.ts` (size and shape, headline is plain
  text, real FFmpeg output), `apps/video-worker/src/handlers/render.test.ts` (a thumbnail is stored
  with each render), `apps/publishing-worker/src/handlers/publish.test.ts` (the designed thumbnail
  is preferred over the poster).
- P24-07: `apps/web/src/features/briefs/templates.test.ts` (every template is a valid brief, ready to
  add except photo memories, which asks for media; every mode covered); checked in a browser (a
  template fills the form and the item is saved with its brief).
- P24-08: `packages/video-core/src/render/render.test.ts` (colour conversion, accent title and
  captions, dark box, end card as plain text, no change without a kit),
  `packages/video-core/src/render/thumbnail.test.ts` (accent headline),
  `apps/video-worker/src/handlers/render.test.ts` (renders with a kit and with a malformed one),
  `apps/api/test/videos.e2e-spec.ts` (bad colour refused, kit frozen per revision),
  `apps/web/src/features/projects/brand-draft.test.ts`; checked live (autopilot video with a blue
  title, boxed captions, "Follow for more" end card and a blue thumbnail headline) and in a
  browser (bad colour explained, kit saved, no page errors).
- P24-09: `packages/ai-core/src/scripts/package.test.ts` (all parts, times, chapters only when long
  enough, script text cannot break the document), `apps/web/src/features/scripts/goals.test.ts`,
  `apps/api/test/videos.e2e-spec.ts` (download, owner only, old versions open); checked live with a
  Gemini script and in a browser (goal added, saved as v2, download offered).
- P24-10: `packages/video-core/src/render/best-part.test.ts` (dark, blurred, frozen and shaking parts
  skipped, different parts on reuse, chosen starts kept inside the clip, a real clip with a black
  opening), `apps/video-worker/src/handlers/render.test.ts` (best part and a chosen start, read back
  from the rendered video).
- P24-11: `packages/ai-core/src/scripts/length.test.ts` (lengths read and not read from requests,
  word counts, no padding, no extra words where facts are verified), `package.test.ts` (chapters),
  `packages/video-core/src/render/join.test.ts` (frame-exact at 24–60 fps over 60 scenes, right
  scene at the right time), `apps/content-worker/src/handlers/script.test.ts` (one fuller draft),
  `apps/api/test/publishing.e2e-spec.ts` (chapters in the description). Checked live: "Make a
  5-minute video that follows one honey bee…" gave 38 scenes, 6 chapters and 274 s of narration in
  80 s (Gemini), and a 305.7 s video that passed every check in 121 s (mock voice, drawn pictures).
- P24-12: `apps/api/test/autopilot.e2e-spec.ts` (a planned item waits, starts at its time, and starts
  early when the person presses Continue).
