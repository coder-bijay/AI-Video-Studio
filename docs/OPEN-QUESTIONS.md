# Open questions for the product owner

Work continues while these are open. Each question lists the default used until you answer.

## Platforms and providers

1. **Social apps.** Do you already have a Google Cloud project, a Meta app and a TikTok developer app?
   If yes, set `GOOGLE_CLIENT_ID/SECRET`, `INSTAGRAM_CLIENT_ID/SECRET` and `TIKTOK_CLIENT_KEY/SECRET`.
   _Until then: publishing is built and tested with stand-in platforms (`SOCIAL_PROVIDER_MODE=mock`)._
2. **Platform review.** Each platform's app review (YouTube API audit, Meta App Review, TikTok audit) needs
   a person to submit. Should we plan for that? _Until then: posts from unreviewed apps stay private._
3. **Image-to-video provider** (for "AI animation" scenes): which one (for example Runway, Luma, Kling,
   Pika), and do you have an API key? _Until then: an FFmpeg stand-in animates stills._
4. **Remotion vs FFmpeg.** Templates (titles, captions, transitions, motion) are built with FFmpeg and libass.
   Remotion needs a paid company licence for teams of more than three people. Keep FFmpeg?
   _Default: FFmpeg._
5. **Voice and music.** ElevenLabs is wired for voice. For background music and sound effects: generate
   them (ElevenLabs sound effects or music API), or use a licensed royalty-free library you supply?
   _Default: original music and effects synthesized in-house (simple, royalty-free), plus user uploads._
6. **LLM provider for scripts and research.** Which provider and model should production use, and is
   there a monthly budget cap? _Default: the configured provider, with deterministic fallbacks in
   development._

## Product

7. **Kids rhymes (mode 4).** The reference link is used only as a style reference. We create original
   lyrics, melodies, characters and avatar. Do you have a mascot or avatar design, a channel name and an age
   range (for example 2–5)? _Default: an original mascot generated per project, ages 2–6._
8. **"Exact same video" (mode 5).** We read this as "follow the user's brief exactly", not "copy someone
   else's video". Confirm? _Default: follow the brief exactly; never copy third-party content._
9. **Product videos (mode 6).** Should specs and prices come only from sources the user gives (for example
   the manufacturer page), or should we also research them on the web? _Default: research, verify, and
   show the sources; prices are always marked with a date._
10. **Teams.** Is this single-user (one owner per workspace) for now, or do you need teams with roles
    (editor, reviewer, publisher)? _Default: single owner; the reviewer is the owner._
11. **Hosting.** _Answered: Vercel (web) and Render (backend), deploying from `main`._ See
    [`deploy-vercel-render.md`](deploy-vercel-render.md).
12. **Pushing to `main`.** _Answered: replace `main` through a pull request._ The old `main` is kept
    as `rebuild/main-backup-2026-12-09`.
13. **Keys on Render.** Check the `avs-shared` group has `WEB_URL`, `ADMIN_EMAIL`, an AI key
    (`GEMINI_API_KEY` or `OPENAI_API_KEY`) and the `S3_*` settings. Optional upgrades: ElevenLabs
    and OpenAI image keys. _Until then: free providers (Gemini, espeak-ng voice, Openverse photos)._
14. **Originality beyond sources.** Scripts are compared with their research sources (Phase 16). Checking
    against other creators' videos, songs or lyrics needs a licensed service (audio fingerprinting or a
    lyrics database). Do you want one, and which? _Default: sources only; the kids-rhyme writer always
    writes its own verses and uses the reference link only for style._
15. **Posters in the asset picker.** Video posters (thumbnails made from your uploaded videos) currently
    appear next to your photos when you pick brief assets. Should they be hidden? _Default: show them,
    labelled; easy to hide._
16. **Brand kit.** Should we build a per-project brand kit (logo watermark, colours, fonts, intro and
    outro cards)? _Default: not built until you confirm._
17. **Personal and first-party videos.** A video about your own life or business ("our weekend trip",
    "our bakery opens on Saturday") is classified as factual, and the verification gate needs at least
    one verified fact from a source. Research may find nothing, so such a video can be stuck. Options:
    (a) give your own page as a source (built in Phase 18; works for products and businesses with a
    website); (b) a "personal" path where you confirm the video only tells your own story, and the
    script may then state no checkable facts at all (any number or fact becomes an error);
    (c) owner-attested claims, shown as "according to <you>". _Default: (a) only, until you choose;
    the gate is not weakened._
18. **Privacy policy and terms.** Google, Meta and TikTok all ask for public privacy policy and terms
    pages before app review. Do you have them, or should we add simple pages to the web app for you to
    edit? _Until then: none; see `docs/SOCIAL-SETUP.md` for the full list of what each review asks._
19. **Channels per project.** Which accounts belong to which project (for example Kids Science → its own
    YouTube channel, Instagram and TikTok)? _Until then: every existing account is linked to every
    project; remove the ones a project should not use in project Settings → Channels._
20. **One video in several formats.** The renderer already makes 9:16, 1:1 and 16:9. But each render is a
    new revision: it withdraws the approval of the previous one and cancels its pending posts, because
    approval covers exactly one revision. Rendering a 16:9 YouTube cut after approving the 9:16 Short
    would therefore undo that approval. Options: (a) format variants of one revision, rendered together
    and approved together (one decision, each file checksummed); (b) keep one approval per file and let
    variants not withdraw each other; (c) keep today's rule. _Default: (c) until you choose; render
    formats one at a time and approve the one you publish._
21. **Pull requests #1 and #3.** They were made against the old codebase that PR #2 replaced and now
    conflict with `main` in about 100 files. Should their features be ported to the new code, or the
    PRs closed? _Default: left open, untouched._
