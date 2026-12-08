# Media rights: nothing in a video may be claimable

Every picture, clip and sound in a generated video must be something nobody else can claim (a
YouTube Content ID match, a takedown or a copyright strike on Instagram or TikTok). These rules hold
in auto mode and manual mode, and there is no setting that relaxes them.

## Allowed sources

| Source | Why it is safe | Where it is enforced |
| --- | --- | --- |
| The owner's own uploads | The owner made them or holds the rights (the upload is their statement); scanned for malware when scanning is on | `assets` upload, `video-worker` |
| Public domain photos: **CC0 or Public Domain Mark only**, from curated collections on Openverse (museums, Wikimedia Commons, iNaturalist, StockSnap…) | No copyright left to claim. Self-labelled uploads (Flickr) are excluded, because anyone can label someone else's photo CC0 | `isPublicDomainWork` in `@avs/ai-core`, re-checked on the live record at import (`importStockImage`), forced on every search and import (API, worker, auto mode) |
| Moving shots made from those photos (zoom in/out, pans: `photoMotion`) | Made by the app with FFmpeg from a public domain photo, so the clip has no other owner | `video-core` |
| AI pictures and AI clips (when an image/video provider is billed) | Made new for the scene. Every one is checked by the AI before use and rejected if it shows or imitates a copyrighted character, mascot, film or game still, famous artwork or photograph, a living artist's style, logos, brands, watermarks or real people | `ai-core/image-gen.ts` (`copiesProtectedWork`), `ai-image.ts`, `ai-clip.ts` |
| Background music | Either a track the app makes for each video with FFmpeg (chords and arpeggios from a mood, no samples or recordings), so it has no other owner, or the owner's own uploaded audio (their statement that they made it or hold the rights). Downloaded "free" or royalty-free music is never used | `video-core/music.ts`, `chooseMusic` in `video-worker/produce.ts`, upload ownership checked in the API and at render |
| Narration (ElevenLabs) and on-screen text | Generated for this video; script lines that copy a source word for word are rewritten | `voice`, `originality.ts` |

## Never used

- Royalty-free stock sites whose licence is not public domain (Pexels, Pixabay, Unsplash, Shutterstock, Getty…). They are free to use, but their clips and music are often registered with Content ID by third parties, so the video can still be claimed.
- CC BY, CC BY-SA or any licence that needs a credit, and anything "non-commercial" or "no derivatives".
- Clips, photos or audio taken from YouTube, Instagram, TikTok, Facebook or other creator platforms (`CREATOR_PLATFORM_HOSTS` are refused as sources, evidence and uploads by URL).
- Government or agency videos (e.g. NASA explainers): the pictures are usually free, but these programmes often contain licensed third-party footage or music.
- Music not made for the video or not public domain / CC0 (background music, when added, follows the same rule).

## Provenance

Every imported or generated asset keeps where it came from: provider, external id, licence, source page and creator for photos; provider, model, prompt and the check's verdict for AI pictures and clips. If a claim is ever made by mistake, that record is the evidence for the dispute.

## Changing these rules

Adding a media source means showing here why its content cannot be claimed and enforcing it in code (search, import and the worker), with tests. "Free to use" is not enough; "public domain or made for this video" is.
