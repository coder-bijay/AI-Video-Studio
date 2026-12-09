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
- [ ] **P24-04 Timeline editing.** Scenes on a timeline: move, duplicate, delete, add, change
      lengths, transitions and visuals, undo and redo; saved as a new script version.
- [ ] **P24-05 Every kind of input, end to end.** Videos made live from each kind of input; bugs
      found are fixed.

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
