# Roadmap — feature-wise task breakdown

This file tracks the project against the _Universal AI Video Studio — Feature-wise Development Plan_.
Each phase maps the plan's tasks to the code that implements them.

**Legend:** ✅ done · 🟡 partial / scaffolded · ⬜ not started · 🔒 blocked on an external decision (spec §20)

| Phase | Feature                         | Priority | Status |
| ----- | ------------------------------- | -------- | ------ |
| 0     | Monorepo foundation             | P0       | ✅     |
| 1     | Authentication / workspace      | P0       | ✅     |
| 2     | Generic projects / content items| P0       | ✅     |
| 3     | Global rules / audience         | P0       | ✅     |
| 4     | AI chat / content understanding | P0       | ✅     |
| 5     | Research / source management    | P0       | ✅ (Wikipedia search; more providers optional) |
| 6     | Claim verification / gate       | P0       | ✅     |
| 7     | Script studio                   | P0       | ✅     |
| 8     | Voice / image / assets          | P0       | ✅ free stock images (Openverse); AI image generation 🔒 |
| 9     | Video rendering                 | P0       | ✅ FFmpeg templates; AI image-to-video 🔒 |
| 10    | Review / approval               | P0       | ✅     |
| 11    | Social connections              | P1       | 🟡 YouTube done; Instagram/TikTok 🔒 app review |
| 12    | Publishing                      | P1       | ✅ (YouTube adapter) |
| 13    | Dashboard / operations          | P1       | ✅     |
| 14    | Production hardening            | P0       | ✅ self-hosted stack (Compose + Caddy) smoke-tested in CI; managed cloud provisioning stays environment-specific |

---

## Phase 0 — Monorepo and infrastructure foundation

| Task | Status | Where |
| --- | --- | --- |
| pnpm workspace + Turborepo | ✅ | `pnpm-workspace.yaml`, `turbo.json` |
| apps: web, api, content/verification/video/publishing workers | ✅ | `apps/*` |
| Shared packages: types, validation, API client, database, queue, storage, AI/research/verification/video/publishing core, logger, config | ✅ | `packages/*` |
| Shared TypeScript, ESLint, Prettier, package boundaries | ✅ | `packages/typescript-config`, `packages/eslint-config` (`no-restricted-imports` blocks app→app imports), `.prettierrc.json` |
| Root scripts: dev, build, lint, typecheck, test, affected builds | ✅ | root `package.json` (`build:affected`) |
| Docker Compose: PostgreSQL, Redis, MinIO with health checks + volumes | ✅ | `docker-compose.yml` (MinIO: `bitnamilegacy/minio`, same as prod — `minio/minio` is no longer on Docker Hub; bucket created private via `MINIO_DEFAULT_BUCKETS`; override with `MINIO_IMAGE`) |
| Independent Dockerfiles per service | ✅ | `apps/*/Dockerfile` (turbo prune) |
| Video-worker image with FFmpeg, Chromium/Remotion deps, fonts | ✅ | `apps/video-worker/Dockerfile` (Noto incl. Devanagari) |
| Hosted deploy: Vercel + Render | ✅ (config) | `render.yaml` Blueprint (API with migrations + seed as `preDeployCommand`, 4 Docker workers, Postgres, Key Value, generated secrets in the `avs-shared` env group), `deploy/render/api.Dockerfile` (verified: migrate + seed + boot on a scratch DB), `apps/web/vercel.json` (Vercel build command verified locally). Going live needs the owner's Render/Vercel accounts and an S3-compatible bucket: docs/deploy-vercel-render.md |
| Free text AI (Gemini) | ✅ | `GEMINI_API_KEY` (free Google AI Studio key) runs all text AI through Gemini's OpenAI-compatible endpoint, default `gemini-3.5-flash-lite`; `AI_PROVIDER` picks gemini/openai/mock explicitly (auto: Gemini → OpenAI → mock). A chosen provider without its key fails at startup. JSON replies tolerate a ```json fence. Verification gate unchanged: model output never counts as evidence |
| Delete projects | ✅ | Project page: Archive / Restore / Delete. Delete is permanent and needs the project name typed; `DELETE /projects/:id/permanent` removes the project's own files (storage first, so a storage failure changes nothing and can be retried), then its videos, research, scripts, approvals, posting history and job history. Media another project still uses is kept (moves to the media library); live posts on platforms stay. Refused (409) while a render or upload is running. Flow diagrams and a user guide as PDFs in `docs/` (`docs/diagrams/generate.py`) |
| Auto mode | ✅ | New video: Manual or Auto (safety confirmation required). Auto runs classify → research → verify → script → scene media → voice/render → thumbnail by itself (BullMQ `autopilot`/`produce` jobs, each step claimed once) and stops at review. Only VERIFIED facts are kept; the rest are left out with a SYSTEM review, never approved; no backed fact = stop. Scene media: owner's photos first, then Openverse CC0/BY/BY-SA photos via keyword queries. Pauses with a plain reason when a step fails for good; “Continue automatically” resumes, “Switch to manual” hands over. `POST /videos/:id/publish-all` (approval + `confirm: true`) posts to all connected accounts or one channel, minus unticked ones, with per-platform title/caption/hashtags and the auto thumbnail; per-account results. Manual Post step unchanged. No AI-generated images/clips (paid only) and no live trend data for hashtags |
| Copyright-safe media and wording | ✅ | Auto mode and the scene editor's “✨ Free photo” use public domain only (CC0 / PDM, `excluded_source=flickr`, re-checked with `isPublicDomainWork` on the live record at import; `findPublicDomainPhoto` picks the best title/tag match). Stock search defaults to public domain. Scene editor shows a rights badge per scene. Sources store `passageHashes` (10-word fingerprints, not text); scripts are rewritten once and refused (`CopiedWordingError`) if they still copy. `ORIGINALITY_RULES` on every script request. Creator platforms (`CREATOR_PLATFORM_HOSTS`) refused as research sources, evidence links and upload source URLs. README “Copyright safety” |
| Auto edit, timing and scale | ✅ | Re-edit any step in auto mode: a saved script edit or a finished fact check continues auto mode (`continueAuto`). Scene editor: “Matching photos” (`POST /stock-images/suggest`: ranked library media + public domain stock), all media behind a toggle, timing panel (`checkSceneTiming`: total vs the video's length, scenes ≥ 1.5 s, narration cut-off, clip loop/trim) with “Fit to N s”; render blocked on errors, API re-checks (400 with `issues`). Auto mode fits scenes to the length (`fitNarration`) and picks transitions (`autoTransitions`: fade, cut for short scenes). Delete one video (`DELETE /content-items/:id/permanent`, render files removed, library media kept). Sidebar in work order. Friendly API errors (no “null”/“undefined”), double-click guard on buttons. Scale: per-provider concurrency limits + polite retries, Openverse cache, `RATE_LIMIT_STORE=redis` |
| Videos by project | ✅ | “My videos” has a project picker (`/library?project=<id>`, kept in the URL; a project badge on a card filters to it). A project page lists its own videos with the same search, stage filters, Edit, Re-create and Delete (shared `VideoLibrary` component) plus “Open in My videos”. Uses the existing `GET /library?projectId=` (owner-scoped) |
| AI scene pictures | ✅ | Auto mode makes a picture per scene with ChatGPT (`gpt-image-1`) or Gemini (`gemini-2.5-flash-image`), `IMAGE_PROVIDER` / `IMAGE_MODEL`. Prompt = topic + scene visual + narration + only the scene's VERIFIED facts (no text, logos, real people; family-safe). The text model then looks at the picture (shows the topic, agrees with the facts, no text/logos/real people, safe); rejected → one retry told why → else public domain photo. A key without image access (401/402/403/404, quota 429) stops AI pictures for that video and falls back. Stored as `AI-generated` assets with prompt/model/facts provenance; idempotent per script version + scene; usage recorded; “AI picture” rights badge. Needs billing on the key (Gemini free tier: quota 0) |
| Photos & clips UX | ✅ | Page explains its purpose (add → use in New video / scene editor → auto mode uses them first). Tabs: Your uploads · Found & made for you (free stock + AI pictures) · Find free photos · Voice & video files. Photo/video filters on picture tabs; “Used in a video” badge (`GET /assets` includes `_count.scenes`); Delete disabled while in use; “Make a video with this” opens New video with `?media=<id>&project=<id>`; AI pictures show the prompt they were made from |
| Auto mode hands-free | ✅ | Auto mode never waits for a clarifying answer (goes ahead with the AI's best reading, says so in the Idea chat). When fewer than half the facts are backed, one deeper research round runs on the same report (each unbacked fact searched on its own + topic, capped at 12 queries, `ResearchPayload.deeper`); then still-unbacked facts are left out as before (only VERIFIED facts reach the script; no fact is ever auto-approved). AI pictures: prompt forbids copyrighted characters/artworks/living-artist styles and the picture check fails closed on `copiesProtectedWork` |
| AI scene clips | ✅ | Auto mode animates the first AI pictures into short clips: Gemini Veo (`veo-3.0-fast-generate-001`, predictLongRunning, image as first frame, 9:16) or OpenAI Sora (`sora-2`, /videos with input_reference 720x1280). `VIDEO_PROVIDER` (default = picture provider), `VIDEO_MODEL`, `AI_VIDEO_MAX_SCENES` (default 2, counts attempts). Clip must be an MP4 ≥ 1 s; a still from its middle passes the same check as a picture (topic, facts, no text/people/protected work); else the scene keeps its picture. Veo download only to Google's own host. Stored as AI-generated VIDEO assets (`fromAssetId`), idempotent per scene, usage recorded, “AI clip” badge. Needs paid video access (local Gemini key: 404) |
| Text layout, revisions, render preview, greeting | ✅ | Headlines lead: 84–92 px bold, upper third (`HEADLINE_TOP` 0.27), backing box, up to 3 lines, one libass event (drawtext only for a `FONT_FILE` override). Captions ≈ half that (libass 10–11 units) on a translucent strip. Re-render asks **Update revision N** (same revision, `target: 'same'` on `PATCH /videos/:id/scenes` and `generate-video`; only while not approved, not posted, not rendering; old video/captions/thumbnail removed, narration kept) or **Save as revision N+1**; approvals shown only for the matching checksum; revision list shows the newest 3 (+ older). Make the video: live 9:16 preview of look + captions + title strip + own photo, a line explaining each option. Scripts: `greeting` field; scene 1 opens with it and the last scene ends with `ending` (`withGreetingAndEnding` adds them if the model forgot) |
| Flow test fixes (manual + auto walkthrough) | ✅ | Walked both modes through the live stack. Fixed: the gate now blocks a factual video when no source-backed fact is left (removing every fact used to open it, and the writer then stated unchecked facts); the evidence judge gets the parts of each page about the claim (`relevantExcerpt`, full page text kept up to 200k chars) instead of the first 4000 characters, which on many sites were only menus; a research retry or deeper round reuses the report's facts instead of extracting reworded duplicates; text AI waits out per-minute limits (5→60 s, `TEXT_RETRY`) and dropped connections instead of failing research, a used-up daily allowance is explained plainly, and a trailing comma in a model's JSON is repaired; auto videos get captions + title strip like the Make the video card; public domain photos ignore mood/style words and a one-word match must be on the video's topic (no puppy for a river scene) |
| No project name on the video | ✅ | The title strip shows only the video's own title (skipped when there is none); the project name is the owner's folder and never appears on screen. Preview and option text updated |
| Optional watermark | ✅ | Make the video → Watermark: short text (e.g. a channel name, ≤ 40 chars) or one of the owner's own images as a logo, bottom-left or bottom-right, small and 70 % opaque for the whole video, below the captions. Stored on the revision (`outputSettings.watermark`); "Use for every video in this project" saves it as `Project.settings.watermark` (`PUT /projects/:id/watermark`), which auto mode uses. Logos must be the owner's checked images (API and worker re-check). Rendered in the final pass with the captions (`finishArgs`: libass text, logo overlay); live preview shows it |
| Clear form errors, long ideas | ✅ | A rejected form now says what is wrong (`readableIssues`: "The idea is too long (at most 20,000 characters).") instead of the generic "Some details are not right"; field details still come back for forms. Ideas, re-creates and chat messages accept up to 20,000 characters (`PROMPT_MAX`) so a whole pasted script fits; New video shows a character counter |
| Automatic scene timing | ✅ | Words are never cut off: after the voice-over is made, the renderer measures it and lengthens any scene that is shorter than its recorded words plus a 0.3 s pause (`sceneSecondsForAudio`; stored on the scene; captions and output check use the final lengths). Scene editor: **Auto timing** (on by default) re-times all scenes from their words on every narration change, keeping the video length when the words allow (`autoTiming`); seconds are set by hand only with it off. "Words need longer than the scene" and "the video runs longer because of its words" are now notes, not errors that block rendering; padded totals still are |
| Auto mode keeps going by itself | ✅ | A step that fails for a passing reason (AI busy/overloaded, per-minute limit, dropped connection, timeout) is retried by itself after 2, 10, then 30 minutes; a used-up daily AI limit is retried when it resets. The stop message says when ("Auto mode tries again by itself in about 10 minutes — nothing to do"); only stops that need the owner (safety, unclear idea, bad input) wait for them. When no fact found a source even after the deeper round, auto mode runs one fresh research round (facts found again, new search) before stopping. Shared rules: `retryDelayMs` in `@avs/queue`; content and video workers both use them |
| Words match the scenes | ✅ | Each narrated scene now lasts its recorded words plus a 0.5 s pause, both ways (no cut-off words, no long silent picture after them); a video clip keeps a longer planned length (`sceneSecondsForAudio`). Captions are timed over the spoken part of each scene, last line held 0.4 s (`buildVtt` `spokenSec`). Script writer: narration that fills under 70 % of the video's length is rewritten once with fuller narration (`narrationShortfall`). Editor Auto timing uses the same words + pause rule; a video shorter only because it has few words is a note, not an error |
| Kids voices | ✅ | Voice picker shows a **Kids voices** group (account voices meant for children, `isKidsVoice`) and **More kids voices** from the ElevenLabs Voice Library for the video's language (free-to-use only; English ones when the library has none in that language — multilingual voices speak it). Free sample players; choosing one adds it to the owner's ElevenLabs voices (`POST /voices/kids/add`, only voices from the list) and selects it. `GET /voices/kids?language=` cached 10 min |
| Voice list outages | ✅ | When the voice provider cannot be reached, the picker no longer claims voice-over is off or asks for a key: it says the provider is unreachable with a **Try again** button, and `GET /voices` keeps serving the last good list (stale cache) during the outage. "Voice-over is off" shows only when no key is configured |
| Paste a script → full video | ✅ | New video: **This is my finished script — use my words** (`ContentItem.ownScript`, on by itself for long or labelled text). The script step splits it into scenes without an AI rewrite (`parsePastedScript`: Video title / Hook / Scene N / timestamps / Narration·VO / Visual·[stage directions] / On-screen text / CTA / Description / Hashtags, markdown and chatbot preambles removed, SFX/music notes not spoken, long paragraphs split at sentence ends), each scene timed to its words. With fact checking on, sentences stating facts no source backed are removed (`removeUnbackedSentences`) and listed as `changes` in the Script step and at the final review. The verification gate is unchanged |
| Fact check follows the prompt | ✅ | Auto-mode fact checking is driven by the request: claims follow the count asked for ("5 facts" → 7 candidates, strongest first; `requestedFactCount`), facts the prompt itself states are extracted as their own claims (mandatory), and a pasted script is checked sentence by sentence in its own wording (`factBrief`). Every search query and deeper-round fact names the subject (`onSubject`: "They live in prides" → "lions live in prides"), and the evidence judge is told the topic so a same-name page (Jaguar the car) is only context. The deeper round also runs when fewer facts are backed than asked for, or a fact the request states is unbacked (`deeperNeeded`) |
| Auto mode never stalls at the fact check | ✅ | A fact check that failed for good (retries used up, or its worker died) now pauses auto mode with the reason — or retries a passing failure (lost worker, busy AI) by itself — instead of showing "Checking each fact…" forever; resuming runs the fact check again (`VERIFY_AGAIN`). Research also wakes auto mode when it ends (a fact check that ended first no longer leaves it waiting). An every-minute sweep (`sweepAutopilot`, `AUTOPILOT_SWEEP_INTERVAL_SEC`) marks steps whose worker died as failed (`LOST_STEP`, after 10 min without progress and only when the queue no longer holds them) and wakes auto items a missed message left waiting. The fact check reads claims 25 at a time with only the fields it needs; Render heap sizes are per-process env (`*_HEAP_MB`). The auto banner shows the running step and its progress (`autoActivity` on `GET /content-items/:id`) and says when a step waits or stalls, with **Continue automatically** when nothing is running. **Check only the key figures** (`ContentItem.factScope = KEY`, migration `20261209150000_fact_scope`): at most 8 claims — specs, prices, dates — instead of every sentence of a long script |
| One revision in several formats | ✅ | Brought over from the rebuild. **Also make** on New video (`ContentItem.extraFormats`) or per render (`RenderOptionsSchema.extraFormats`): a square 1:1 (1080×1080) and a landscape 16:9 (1920×1080) file rendered from the same scenes, voice and music as the vertical video, each checked like it (`VideoFormat`, migration `20261209160000_multi_format_revisions`); text sizes follow the short side (`textScale`). One approval covers every file: approving needs every asked-for format, and their checksums are stored (`Approval.formatChecksums`). Posting picks the file per request (`PublishSchema.format`, `PublishJob.format`); the publishing worker re-checks that the file is the approved one (`isPublishable(video, approval, format)`). Re-rendering a revision in place removes its old format files. Video page: a download per format |
| Numbers must be on the page | ✅ | Brought over from the rebuild. A source only supports a claim when every figure in it (specs, prices, dates; thousands separators and the Indian `8,09,900` style read alike) appears on the page; otherwise the AI judge's "supports" is counted as context and the reason is shown (`guardSupport`, `figuresIn`; numbers in the subject's own name are ignored) |
| Admin password reset on deploy | ✅ | Brought over from the rebuild. `ADMIN_RESET_PASSWORD=true` makes the seed set the admin password from `ADMIN_PASSWORD` again and sign out the admin's sessions (`passwordResetRequested`); docs/deploy-vercel-render.md "Cannot sign in?" |
| Follow a brief, or expand an idea | ✅ | Every request is read as one of three kinds (`readBrief`). **Full script** (every scene has words): used word for word. **Plan / brief** (steps, scene headings, picture descriptions, some lines, settings): everything given is kept exactly — words, step order, picture descriptions (`visualPrompt` drives AI pictures and photo search), on-screen text, title, CTA, hashtags — and the AI only fills the gaps (`storyboardRules` + `mergeBrief`, owner parts always win). **Basic idea / title**: the AI plans the whole video around it — related points, facts, concrete picture ideas per scene, on-screen text, hashtags (`IDEA_RULES`). Settings in any request are applied: Duration/Length (also "in 60 seconds" in an instruction), Topic, Audience, Tone, Style, Music, and instructions ("Make it fun") become writing rules (`briefRules`); instructions, markdown headings and "Steps:" items are never narrated. New video option renamed **Follow my script or plan exactly** |
| Auto mode handles every asset | ✅ | Pictures follow the request: the brief's topic, **Style** and **Audience** describe every AI picture, scene picture descriptions are used as written, and the owner's uploads go on the scenes they show (file-name words become tags at upload; `placeOwnMedia`), then on scenes asking for "my photo/clip", then the first free scenes. **Background music** (owner request #2): a track the app makes for each video with FFmpeg in a mood (calm, cheerful, gentle, upbeat, mysterious, epic; `video-core/music.ts`) or the owner's own MP3/WAV, mixed under the narration with sidechain ducking, fade in/out, voice kept at full level. Auto mode picks it from the New video choice, else the brief's Music line ("none" = off), else tone / kind of video (`chooseMusic`); manual mode picks it in Make the video. Nothing downloaded, so nothing to claim (docs/media-rights.md). `ContentItem.music` (migration 20261208120000), `OutputSettings.music` |
| Video file names | ✅ | Downloads are saved as `<video title>-rev<N>-<render date>-<8-char checksum>.mp4` (e.g. `fun-facts-about-dogs-rev10-20261206-893e4173.mp4`) from both Video & review and Export (`videoFileName`). Titles in any script are kept (UTF-8 `filename*` per RFC 6266, ASCII fallback); `GET /videos/:id/download` returns `downloadUrl` + `filename` next to the playable `url` |
| Claim-safe media, moving photo shots | ✅ | Rules in [docs/media-rights.md](docs/media-rights.md): only own uploads, public domain photos (CC0/PDM, curated), shots made from them, and checked AI pictures/clips; royalty-free stock sites (Pexels, Pixabay…), CC BY, creator platforms and agency explainers are never used. Photo search and import are public domain only everywhere (API, worker, UI toggle removed). Photo scenes become moving shots: six eased camera moves (`photoMotion`: zoom in/out, pan left/right/up/down) chosen from the script's motion hint or rotating per scene |
| Fact check optional (off by default) | ✅ | Owner decision 2026-12-07: idea → script without research or manual fact checks. `ContentItem.factCheck` (default false, migration `20261207120000_fact_check_optional`); the gate (`evaluateScriptGate` `factCheck`), API, script worker and auto mode skip research when off; the writer then gets `CAREFUL_FACT_RULES` (well-known facts only, no shaky numbers, people, advice). Safety review, originality rules and claim-safe media still apply; approval stays manual. "Check facts against real sources" on New video and in the Fact-check step turns the full flow back on |
| Text AI failover + free Google models | ✅ | One chain instead of one text AI: OpenAI → every free Google AI Studio model (gemini-3.5-flash-lite, 3.5-flash, 3.1-flash-lite, 3-flash-preview, gemma-4-26b/31b; each has its own free daily allowance) → Claude (`ANTHROPIC_API_KEY`, official SDK, claude-opus-5-5). `FailoverTextProvider` (ai-core/failover.ts) moves a failed call to the next AI and benches a used-up one until it is back (`cooldownMs`); `AI_STRATEGY=balance` takes turns; when all fail, the error leads with the soonest daily reset so auto mode waits for it. Gemma `<thought>` notes stripped from replies |
| Fair job queue | ✅ | Quick steps never wait behind long ones: BullMQ priority per job (`JOB_PRIORITY`: autopilot 1, classify/publish 2, script/import 3, verify 4, render/produce 5, research 6), `CONTENT_WORKER_CONCURRENCY` default 4, and `AI_MAX_CONCURRENT` now applies per AI model (`providerLimits.aiFor`) so a busy model never holds up calls that failed over to another. Auto-mode panel hides "Check facts" when fact check is off |
| Short page heading for pasted scripts | ✅ | The video page heading (and post/delete dialog titles) use `shortTitle`: the script's own "Video title:" if it names one, else its first readable line, markdown and links stripped, cut at a word near 70 chars. Before, a pasted script showed in full as the heading until the AI named the topic |
| Social app setup from the UI | ✅ | Social accounts page walks through each platform's developer app (steps, console link, copyable redirect URL) and takes its two keys; stored encrypted per user (`ProviderCredential` `app:<PLATFORM>`), secret never returned, `.env` keys as fallback. Real Instagram (Instagram Login, Reels container → publish, 60-day token refresh) and TikTok (Content Posting API, creator info, chunked file upload, status) adapters replace the review-gated stubs. Privacy each platform can honour is checked before upload (Instagram public only; TikTok public/private). https-only platforms are flagged on localhost |
| Channels (multi-account publishing) | ✅ | A channel names one brand's accounts, at most one per platform ("motoupdates" = its YouTube, Instagram, TikTok); any number of channels per owner. Social accounts page: add/rename/delete channels, link a connected account or connect a new one straight into a channel slot (OAuth state carries the channel). Post step: pick a channel (or a single account), untick any platform, one form with the strictest limits; each destination is its own idempotent publish request. Deleting a channel keeps its accounts. Migration `20261205140000_social_channels` |
| Natural voice in 90+ languages | ✅ | ElevenLabs `eleven_v4` by default (most natural model; `eleven_multilingual_v2` refused Nepali). One language list (`LANGUAGES` in shared-types, the v4 set) drives validation, the AI prompts (scripts are written in that language) and a language picker on the create and project pages. On-screen text picks the Noto family per script; text in complex scripts (Devanagari, Bengali, Tamil, Arabic…) and all burned-in captions go through libass with HarfBuzz shaping (`ass=…:shaping=complex`), since drawtext breaks vowel signs and conjuncts. Images add `fonts-noto-cjk` |
| AI-suggested sources | ✅ | `SEARCH_PROVIDER=ai` (default with OpenAI/Gemini): the writing AI names candidate pages, each is opened through `safeFetch`; only pages that load with real text become sources, and evidence is judged from that text (invariant 1 and 4 hold). Wikipedia is the fallback when `WIKIPEDIA_USER_AGENT` is set (`FallbackSearchProvider`) |
| Clean provider config | ✅ | One `.env.example` with only the keys people set (services, login, `OPENAI_API_KEY` / `GEMINI_API_KEY`, `ELEVENLABS_API_KEY`, YouTube); text AI picks OpenAI, then Gemini (free tier), then demo text; local Ollama removed |
| Sturdier model replies | ✅ | Model replies are validated and normalised before they reach the database (`model-output.ts`): unknown claim types count as FACTUAL + mandatory, unknown risk as MEDIUM, an unclear evidence verdict as CONTEXT, unknown scene modes as animated text; missing script fields default to empty |
| Single env file | ✅ | Root `.env` is the one place for keys: `@avs/config` `loadRootEnv()` (API + workers via `tracing.ts`), `next.config.mjs`, Prisma/seed/ops/e2e via `node --env-file-if-exists`; real env vars always win. All env reads go through the Zod schema (search, platform credentials, fonts, subtitles, OTel added). `.env.example` trimmed from 60 to 20 keys; `docs/configuration.md` lists every optional key with its default. Removed the unread `IMAGE_PROVIDER_API_KEY`/`VIDEO_PROVIDER_API_KEY` |
| Codebase cleanup | ✅ | Survey of all 23 workspace packages (all in use), unimported source files (none besides entry points) and unused exports. Removed the dead `MockSearchProvider` (`NoSearchProvider` is the real "no search" path) and `WORDS_PER_SECOND`, plus `api-client`'s unused `@avs/shared-types` dependency. New `pnpm clean` deletes build output and caches (`dist`, `dist-test`, `.next`, `.turbo`) |
| Env var docs + local setup | ✅ | `.env.example` (grouped; lists every local service URL and all provider URLs), `README.md` |
| Provider base URLs | ✅ | `OPENAI_BASE_URL` (any OpenAI-compatible API), `ELEVENLABS_BASE_URL`, `OPENVERSE_BASE_URL`; validated at startup by `providerBaseUrl` (https only, plain http only for localhost; no credentials/query in the URL) |
| CI: frozen install, lint, typecheck, build | ✅ | `.github/workflows/ci.yml` |
| Unit/integration test conventions + test DB | ✅ | `node:test` per package; CI Postgres service + `prisma db push` |

## Phase 1 — Authentication and workspace shell

| Task | Status | Where |
| --- | --- | --- |
| Login, session loading, logout, protected routes | ✅ | `apps/web/app/login`, `apps/web/app/(app)/layout.tsx` |
| Responsive shell, navigation, loading/empty/error states | ✅ | `apps/web/app/(app)/layout.tsx`, `components/ui.tsx` |
| AuthModule + UsersModule | ✅ | `apps/api/src/auth/*` |
| login / refresh / logout / me | ✅ | `auth.controller.ts` |
| Auth guard + owner identity context | ✅ | `common/common.ts` (`AuthGuard`, `@CurrentUser`) |
| ownerId filtering on every resource | ✅ | `common/ownership.ts` |
| HTTP-only secure cookies, CSRF, rotation | ✅ | SameSite=strict cookies, `x-requested-with` header check, single-use rotating refresh tokens; single-flight refresh in `api-client` |
| Tests: cross-owner access denied | ✅ | `apps/api/src/gate-bypass.test.ts` |
| Server-side sessions: single-use refresh tokens, reuse detection, logout revocation | ✅ | `apps/api/src/auth/sessions.ts` (`Session` model; HMAC-only storage; compare-and-swap rotation; 30 s benign-race window; 7-day idle / 30-day absolute expiry); guard rejects access tokens of revoked sessions |
| Tests: expired sessions, refresh races, reuse, logout | ✅ | `apps/api/src/auth/sessions.test.ts` (concurrent refreshes against an interleaving, atomic in-memory store) |
| Tests: same scenarios against a live Postgres | ✅ | `apps/api/src/auth/sessions.pg.test.ts` (10 concurrent refreshes → one rotation, reuse revocation, ms-precision expiry, logout, purge, cascade); runs when `TEST_DATABASE_URL` is set (CI sets it) |

## Phase 2 — Generic projects and content items

| Task | Status | Where |
| --- | --- | --- |
| Project list/create/edit/archive/detail UI | ✅ | `apps/web/app/(app)/projects/*` |
| ER diagram of the full data model | ✅ | `docs/er-diagram.md`: Mermaid overview of all 30 tables plus a detailed diagram per area (keys, columns, links with no FK), the real `ON DELETE` behaviour, and every enum. It turned up a bug, fixed below. |
| Category, description, audience, language, visual style | ✅ | project form |
| Content-item list/create inside a project | ✅ | project detail page |
| Samples: Cat Facts, Science for Kids, Motorcycle Reviews | ✅ | one-click samples in the new-project form |
| Project + ContentItem models | ✅ | `packages/database/prisma/schema.prisma` |
| CRUD APIs, validation, cursor pagination | ✅ | `projects.controller.ts`, `content.controller.ts`, `common/pagination.ts` |
| Motorcycle data as optional extension | ✅ | `Motorcycle`, `MotorcycleSpecification` + `PUT /content-items/:id/motorcycle` |
| Initial SQL migration | ✅ | `packages/database/prisma/migrations/20261204012359_init` (verified: no drift against `schema.prisma`) |
| Create project with audience "None" | ✅ | fixed: the select posted `''`, which hit the FK and returned 500; `ProjectSchema` now maps `''` → `null` (found in local browser test) |
| Video library across projects | ✅ | `GET /library?q=&status=&projectId=` (`content/library.controller.ts`): owner-scoped, newest activity first, search over prompt/topic/project. Each row shows the newest script's title, the newest render, whether that exact revision is approved, and where it is published. Web: `/library` ("My videos") with search, filters, Open & edit, Re-create |
| Re-create a video | ✅ | `POST /content-items/:id/recreate` (202 + job): a new idea copying prompt, length, languages, voice and media (each overridable; media re-checked, project owner-scoped). Starts again at classification: nothing verified, scripted or approved carries over. The original is untouched |

## Phase 3 — Global settings, rules and audience profiles

| Task | Status | Where |
| --- | --- | --- |
| Global settings screen | ✅ | `apps/web/app/(app)/settings` |
| Versioned content rules editor + activation | ✅ | edit writes version N+1, deactivates N |
| Audience profile CRUD | ✅ | settings page + `/audience-profiles` |
| Inherited vs overridden project settings | ✅ | `GET /projects/:id/resolved-settings`, shown on project page |
| ContentRuleSet, ProjectRuleOverride, AudienceProfile APIs | ✅ | `settings.controller.ts`, `PUT /projects/:id/rule-overrides` |
| Deterministic precedence + resolved-context snapshots | ✅ | `packages/ai-core/src/context.ts` (`assembleContext`, hashed snapshot) |
| Overrides cannot weaken safety/verification | ✅ | allow-list + `NEVER_WEAKEN` keys, tested in `context.test.ts` |

## Phase 4 — AI chat and content understanding

| Task | Status | Where |
| --- | --- | --- |
| Project chat + history | ✅ | `components/workspace/chat.tsx` |
| Prompt, attachments, language, duration preferences | ✅ | `CreateContentItemSchema` (attachments as asset ids) |
| Requested video length is honoured per item | ✅ | `ContentItem.targetDurationSec` (migration backfills it from the first message); context layer 7 beats project defaults/overrides (`assembleContext({ item })`), never rules; `fitSceneDurations` rescales the model's scenes to the target; editable with `PATCH /content-items/:id` for the next script |
| Show topic, type, audience, risk, clarification | ✅ | “Detected intent” panel |
| Job progress via SSE / polling | ✅ | `GET /jobs/:id/events`, `useJob` |
| Conversation + Message APIs | ✅ | `content.controller.ts` |
| OpenAI adapter + Zod output schemas | ✅ | `packages/ai-core` |
| Classify factual/fictional/mixed/opinion/instructional | ✅ | content-worker `classify` |
| Critical ambiguity → clarification | ✅ | `needsClarification` → assistant asks; follow-up re-classifies |
| User/retrieved text treated as untrusted | ✅ | fenced `<untrusted_input>` + platform safety rule |

## Phase 5 — Research and source management

| Task | Status | Where |
| --- | --- | --- |
| Research Studio report + progress | ✅ | `components/workspace/research.tsx` |
| Failed research ends cleanly (2026-12-04) | ✅ | report → `FAILED` + `error` (shown in Research tab), item → `CLASSIFIED`; retries reuse stored claims (no duplicates); `AWAITING_REVIEW` only after the verify hand-off; migration repairs reports already stuck. `content-worker/src/research-status.ts`, unit + live-Postgres tests |
| Sources with publisher, dates, URLs, evidence summaries | ✅ | same |
| Source exclusion/flagging with audit trail | ✅ | `POST /research-reports/:id/sources/:sourceId/exclude`, `AuditEvent` |
| ResearchReport + Source models | ✅ | schema |
| Search adapter + retrieval pipeline | ✅ | `WikipediaSearchProvider` (`ai-core/src/search.ts`), free and keyless, on when `WIKIPEDIA_USER_AGENT` names an operator contact (Wikimedia throttles anonymous clients; local test without one got 429, now reported with Retry-After). Revision permalinks (`oldid`), type REFERENCE, one publisher (so never enough alone for ≥2 independent publishers), disambiguation pages skipped, requests ≥1 s apart. `none` returns nothing; nothing is ever fabricated. Paid web search stays optional |
| Research plan from topic/category/risk/freshness | ✅ | `planResearch` |
| Metadata, retrieval date, URL fingerprint | ✅ | `research-core` `fingerprint`, `canonicalUrl` |
| Dedupe; record stale/inaccessible | ✅ | `dedupeSources`; `accessible` flag via `safeFetch` |
| SSRF protection | ✅ | One shared fetcher, `@avs/net` (`safeFetch`), for research pages and stock downloads: the address is checked when the socket connects (no DNS-rebinding window) and on every redirect hop; private, loopback, link-local/metadata, multicast, reserved, NAT64 and IPv4-mapped (incl. hex) addresses refused; body capped while streaming (research pages truncated at 2 MB instead of read whole); overall deadline. `assertPublicUrl` still gives an early, readable refusal |
| Immutable research snapshots | ✅ | `finalize` writes `snapshot` + `snapshotId` |
| Category-specific preferences + risk thresholds | ✅ | `SOURCE_PREFERENCES`, `thresholdFor` |
| Manual source entry | ✅ | “Add a source as evidence” |

## Phase 6 — Claim verification and mandatory gate

| Task | Status | Where |
| --- | --- | --- |
| Verification Studio: claims, evidence, source links, all statuses | ✅ | `components/workspace/verification.tsx` |
| Human review with rationale | ✅ | approve / reject / reword / remove |
| Blocked status + exact blockers | ✅ | gate card |
| FactClaim, ClaimEvidence, VerificationReview | ✅ | schema |
| Evaluate support/contradiction/quality/freshness | ✅ | `decideClaimStatus` (confidence scores deliberately ignored) |
| Category/risk policy | ✅ | `thresholdFor` (high risk ⇒ human review) |
| Gate enforced in API **and** worker | ✅ | `GateService` + re-check in content-worker `script` |
| Re-verify edited claims, reject stale snapshots | ✅ | text change resets to `UNVERIFIED`; worker rejects stale report id |
| Tests: direct API calls can't bypass the gate | ✅ | `gate-bypass.test.ts` |
| Tests: fictional bypasses sourcing only, still safety-checked | ✅ | `gate.test.ts` |
| Tests: audit history / policy version | ✅ | stored on every `VerificationReview` |
| Clearer fact-check flow | ✅ | One checklist (back up each fact → safety review → **Lock facts & continue**). Each fact card offers three plain choices: add a source link (saved as evidence, then your approval citing it), change the wording, or leave it out. Gate reasons are plain words with a `kind` (safety / lock / claim) and "Fix this →" links; no raw status codes. Locking is refused (409) while a fact or the safety review is still open, so a report can no longer be frozen in a state the script can't use; an already stuck one offers "Start the fact-check again" |
| Say what the server is missing | ✅ | `/settings/global` reports text AI (mock = demo mode), source search and file storage; a notice on New video, the workspace and Settings explains the effect and the fix. Uploads, stock imports and renders answer 503 at once when production still points at the local MinIO default, instead of a job failing after retries. Mock facts read "Placeholder fact N" |

## Phase 7 — Script Studio and versioning

| Task | Status | Where |
| --- | --- | --- |
| Scene-based script editor | ✅ | `components/workspace/script.tsx` |
| Hook, narration, text, timing, visual/motion prompts | ✅ | same |
| English/Nepali variants + version comparison | ✅ | language tabs + “compare with” |
| Claim links on factual segments | ✅ | green claim chips per scene |
| Script + ScriptVersion (immutable, per language) | ✅ | `@@unique([scriptId, language, version])`; edits create N+1 |
| Deterministic context assembly | ✅ | `assembleContext` snapshot stored in `generationContext` |
| Schema-validated output, claim ids filtered to snapshot | ✅ | `StructuredScriptSchema`; worker drops unverified ids |
| Titles, descriptions, captions, hashtags, thumbnail text | ✅ | `metadata` block |

## Phase 8 — Voice, image and asset generation

| Task | Status | Where |
| --- | --- | --- |
| Media Library: upload, preview, tags, reuse | ✅ | `apps/web/app/(app)/media` |
| Signed preview URL per asset | ✅ | `GET /assets/:id/url` (owner-scoped, 10 min) |
| Voice selection, preview, pace, pronunciation controls | ✅ | `components/voice-picker.tsx` on the project page (default) and the Video tab (per-item override); `GET /voices`, `POST /voices/preview` (rate-limited, usage-tracked), `GET/PUT /projects/:id/voice`, `GET/PUT /content-items/:id/voice` |
| One voice resolver for preview and render | ✅ | `ai-core/src/voice.ts` (`resolveVoiceSettings`: item → rule override → project → default; `applyPronunciation` is Unicode/Devanagari-aware and changes speech only, not subtitles) |
| Asset model + signed upload/confirm | ✅ | `assets.controller.ts` |
| ElevenLabs adapter | ✅ | `ElevenLabsVoiceProvider` (synthesis with pace, voice list, timeouts), used by API preview and video-worker |
| Free stock images (Openverse, no key) | ✅ | `ai-core/src/stock.ts` (`OpenverseProvider`: CC0 / PDM / CC BY / CC BY-SA only, mature excluded, Zod-validated) → `GET /stock-images`, `POST /stock-images/import` (202, `IMPORT_ASSET` job) → `video-worker/src/stock-import.ts` (lookup by id, SSRF-safe download `net/src/safe-fetch.ts`, magic-byte check, provenance + credit line on the asset, idempotent). Media Library search grid; CC BY/BY-SA credits appended to the publish description (`publishing-core/src/credits.ts`, preview in the publish form; refused rather than cut if over the limit). Verified live: search → import → checksum-matched object |
| AI image / image-to-video generation | 🔒 | interface only (`ImageProvider`); provider choice per spec §20 (stock images cover visuals meanwhile) |
| Provenance metadata | ✅ | provider, model, prompt, license, `generation` JSON |
| Timed subtitles | ✅ | `buildVtt`, stored as SUBTITLE asset |
| Retries + reuse of successful assets | ✅ | narration reused by language + voice + pace + spoken-text key (`narrationKey`) |
| MIME / signature / size validation, private storage, signed URLs | ✅ | allow-list + `sniffMime` re-check in worker |
| Nepali pronunciation evaluation | 🔒 | needs listening tests |

## Phase 9 — Video composition and rendering

| Task | Status | Where |
| --- | --- | --- |
| Scene timeline UI, render modes, progress, preview | ✅ | `components/workspace/video.tsx` |
| Video + VideoScene immutable revisions | ✅ | `@@unique([scriptVersionId, revision])` |
| AI image-to-video | 🔒 | provider pending |
| Render templates (free tools only — FFmpeg, no Remotion) | ✅ | `packages/video-core/src/templates.ts`: Clean / Bold / Kids — animated background, title strip on scene 1, dip-to-black transitions that keep scene timing exact, text that wraps and shrinks to fit, scaled to output size. Chosen per render (`RenderOptionsSchema`), stored on the revision. Real-FFmpeg render test (`render.ffmpeg.test.ts`, FFmpeg 5.1 and CI) |
| FFmpeg composition, encoding, audio, optional subtitle burn-in | ✅ | `video-core` `renderScenes`; captions are on by default per render and split into short cues. Fixed: burned captions were off-screen (libass `MarginV` is in 288-line units), Latin on-screen text drew as boxes (the only font was Noto Sans Devanagari — now one font per script), and `%` or `\` in on-screen text dropped the line (`expansion=none`) |
| 9:16 1080×1920 30fps H.264/AAC | ✅ | verified with a real render |
| Validate integrity, duration, dimensions, audio, subtitle timing | ✅ | `validateOutput`, `validateVtt` |
| Temp cleanup + resumable | ✅ | `finally rm`; idempotent re-delivery |

## Phase 10 — Review, editing and exact-revision approval

| Task | Status | Where |
| --- | --- | --- |
| Preview/review page, scene edits, regeneration | ✅ | video panel + `/videos/:id` |
| Revision history | ✅ | revision buttons |
| Approve/reject with comments | ✅ | `POST /videos/:id/revisions/:rev/approve|reject` |
| Approval bound to revision + checksum | ✅ | `isPublishable` |
| New render invalidates approval | ✅ | approvals never transfer |
| Tests: approve N, render N+1 ⇒ N+1 not approved | ✅ | `gate.test.ts`, `gate-bypass.test.ts` |
| Scene visuals owner-scoped (fixed 2026-12-04) | ✅ | Scene edits accepted any `assetId`, so another owner's image could be rendered into a video. Now only the owner's own confirmed IMAGE/VIDEO assets; anything else is a 404 like a missing asset (`scene-assets.test.ts`). The render worker refuses a foreign or unconfirmed asset too, a publish thumbnail must be a confirmed upload, and chat attachments (`attachmentAssetIds`) are checked the same way. Verified live |
| Your own photos & videos in the video | ✅ | Drop/pick files when creating an idea or in the workspace (`components/media-tray.tsx`: upload straight away, waits for the malware scan, reorder/remove, drag tiles). Kept per item as `ContentItem.mediaAssetIds` (migration backfills it from first-message attachments; `PATCH /content-items/:id` replaces it, own confirmed IMAGE/VIDEO only). `generate-video` places them on scenes 1, 2, 3… (`placeMedia`, re-checked at render time; `useItemMedia: false` to skip); other scenes use template motion |
| Scene editor | ✅ | `components/workspace/scene-editor.tsx`: per scene, a photo/clip slot (drag a tile or file, upload, library pick, remove), narration (read-only for scenes that state verified claims), on-screen text, seconds, transition. A live timeline; "Render revision N+1" sends only the changed fields. Edits always create a new revision that needs its own approval |

## Phase 11 — Social account integrations

| Task | Status | Where |
| --- | --- | --- |
| Account list, status, connect/callback/disconnect UI | ✅ | `apps/web/app/(app)/integrations` |
| Capabilities + permission requirements | ✅ | `GET /platforms`, missing-scope warning |
| OAuth state validation (+PKCE, single-use, 10 min) | ✅ | `OAuthState` model, `publishing.controller.ts` |
| YouTube OAuth + token refresh | ✅ | `YouTubeAdapter` |
| Instagram / TikTok | 🔒 | `ReviewGatedAdapter` until app review is complete |
| Tokens encrypted at rest | ✅ | AES-256-GCM with key ids for rotation (`config/crypto.ts`) |

## Phase 12 — Publishing and scheduling

| Task | Status | Where |
| --- | --- | --- |
| Platform selector + metadata review | ✅ | `components/workspace/publish.tsx` |
| Per-platform title/caption/description/hashtags/privacy | ✅ | with live length limits (`PLATFORM_LIMITS`) |
| Publish now + schedule with final confirmation | ✅ | `ConfirmDialog`; API requires `confirm: true` |
| History, status, retry, cancel | ✅ | workspace + `/publishing` |
| PublishJob + PublishLog | ✅ | schema |
| Exact-revision approval required (API **and** worker) | ✅ | `isPublishable` in both |
| Idempotency keys, remote ids/urls | ✅ | `idempotencyKey()` unique per revision/platform/account |
| Upload, processing polling, scheduling, retries, reconciliation | ✅ | publishing-worker (`reconcile` before every upload) |
| Partial success across destinations | ✅ | one PublishJob per destination |
| Thumbnail upload | ✅ | Pick a media-library image per destination (`thumbnailAssetId`), checked against `capabilities().thumbnail` (`checkThumbnail`); worker sets it right after upload/reconcile via YouTube `thumbnails.set`. A refused thumbnail never fails the publish: it is logged with an actionable reason (e.g. unverified channel) and retried alone via `POST /publish-jobs/:id/thumbnail/retry`. Instagram/TikTok: not offered until app review |
| Hashtag suggestions per platform | ✅ | `suggestHashtags` (`packages/publishing-core/src/hashtags.ts`): free and deterministic. Order: project tags, the script model's tags, topic/title words, category tags, then the platform's discovery tag. Capped at 5 for Instagram/TikTok (their Dec 2025 limit) and 15 for YouTube. `GET /videos/:id/hashtags?platform=`; "Suggest" button in the publish form |
| Export for manual upload | ✅ | `GET /videos/:id/export`: same rule as publishing (exact approved revision + checksum). Returns a signed MP4 download with a filename (`downloadUrl(..., { filename })`), the description with required image credits, and a ready caption + hashtags per platform. `components/workspace/export.tsx` (copy caption/hashtags, swap tags) |

## Phase 13 — Dashboard, notifications, monitoring and costs

| Task | Status | Where |
| --- | --- | --- |
| Recent projects/content, pending verification/approval/publishing | ✅ | dashboard |
| Job-failure, review, publish notifications | ✅ | `GET /notifications` |
| Provider usage + estimated cost | ✅ | `UsageEvent`, `GET /usage` (cost per project & job) |
| Structured logs + correlation ids | ✅ | `@avs/logger` (redacts secrets), `x-request-id`, `correlationId` in payloads |
| Queue depth, failures, durations | ✅ | `GET /ops/queues` |
| Cancellation, dead-letter inspection, controlled retry | ✅ | `POST /jobs/:id/cancel`, `GET /ops/dead-letters`, retry endpoint |
| Metrics export (Prometheus) | ✅ | `GET /api/v1/ops/metrics` (bearer `METRICS_TOKEN`, 404 when unset): HTTP counters/histograms by route template, BullMQ queue depth, job/provider/render/publish aggregates; dependency-free registry in `@avs/logger` (`metrics.ts`) with per-collector timeouts; scrape config + alerts in `docs/runbooks.md` |
| Distributed traces (OTel) | ✅ | `@avs/tracing` (off unless `OTEL_EXPORTER_OTLP_ENDPOINT`): HTTP, Nest, fetch, Prisma, Redis; trace context through queue payloads (`packages/queue/src/tracing.ts`); `trace_id` in logs; query strings and secrets scrubbed. Jaeger via `--profile tracing`. Verified API → content worker in one trace locally |

## Phase 14 — Production hardening and rollout

| Task | Status | Where |
| --- | --- | --- |
| Fix: account deletion blocked by approvals / publish jobs | ✅ | `Approval.reviewerId` and `PublishJob.socialAccountId` were `RESTRICT`, so `DELETE /users/me` never finished for anyone who had approved or published a video (found while drawing the ER diagram). Migration `20261205110000_account_deletion_cascades` makes both `CASCADE`; disconnecting a social account still only revokes it, so history is kept. New live-Postgres test seeds the full flow (claim + human review, script, video, approval, social account, publish job + log) and runs the real worker |
| Sidebar profile | ✅ | `components/profile-menu.tsx` replaces the bare email: an initials avatar (stable colour per user), name and email; it opens an accessible menu (arrow keys, Escape, outside click) with Edit profile (display name via `PATCH /users/me`, live avatar preview), Settings and Sign out. The Next dev badge moved to bottom-right |
| Photos & clips page (`/media`) redesign | ✅ | Tabs: **Your media** (uploads + imported stock), **Free stock photos** (Openverse search), **Made by the studio** (renders, captions, narration: preview/download only, because deleting a render's file would break that video). Preview grid with real thumbnails (signed URLs) and video frames, kind chips with counts, project filter, search by tag/licence/creator. Multi-file drop zone with per-file progress and client-side type/size checks (same list as `ALLOWED_UPLOAD_MIME`); rights and tags optional. Preview dialog: large image/video/audio, origin, project, licence, creator credit, source link, delete with confirmation (a friendly message when a file is used in a video). New shared `Dialog` in `components/ui.tsx`; `ConfirmDialog` builds on it (+ `danger`) |
| UX polish: plain language | ✅ | Owner: "make it more user friendly". Every badge goes through `lib/labels.ts` (`humanize`): status codes read as words ("Needs a source", "Animated text", "Story"), and the raw code stays in the tooltip. Sidebar with icons, grouped Create / Share / Account ("Photos & clips", "Social accounts", "Posting history"). Home leads with the next video, not ops: a stage-count row that matches the library filters (`GET /dashboard` → `stages`, owner-scoped, tested), a per-video "next action" button (`lib/flow.ts` `nextAction`/`contentHref`), and queues, failed tasks and AI cost in a collapsed "System status" (opens by itself when something failed). The fact-check gate is a 3-item checklist (facts backed by a source · safety review · lock facts); the raw gate reasons are under "Details". Script: "Write the script" / "Write a new version", AI-only fields under "More options", an unsaved-changes hint. Voice: names instead of voice IDs, "normal speed", a plain "voice-over is off" note, pronunciation fixes collapsed. Social accounts: says it is optional (Export works without it), setup requirements collapsed. Library cards lead with the next action and honour `?status=` |
| Guided 7-step flow (easier UI) | ✅ | `/create` (one page: topic + examples, length chips, language, project, photo/video drop zone) and the workspace stepper in `app/(app)/content/[id]/page.tsx`: Idea → Fact-check (fiction: safety review only) → Script → Voice & media (+ "Make the video": look, captions, title strip, use my media) → Video & review → Export → Post. Each step shows a "what now" bar with the next action; steps unlock in order and `?step=` deep-links. The step stays put when background work finishes; the Next buttons advance it. Header: plain-language stage, editable length, Re-create. "New video" in the sidebar, dashboard banner, stage labels everywhere (`lib/flow.ts`). Browser-tested on the live stack (FFmpeg via Docker): create with photos → fiction safety gate → script → render with the photos → scene edit → rev 2 → approve → export download (attachment MP4) → post step → library. Fixes found in that run: uploads now keep selection order, scene editor gets the full width, the preview caption track is only on by default when captions are not burned in |
| Separate CI/CD per service | ✅ | `.github/workflows/deploy-*.yml` → `_deploy-service.yml` |
| Managed Postgres/Redis/S3, TLS, private networking, secrets | ✅ (self-host) | `deploy/compose.prod.yml` + `deploy/Caddyfile` (free tools only): Caddy is the only service with published ports (automatic HTTPS, HSTS, security headers, `/ops/metrics` not public); Postgres/Redis on an internal `data` network, web↔API on an internal `app` network; Redis password; private MinIO bucket reached only through signed URLs on a files subdomain (`S3_PUBLIC_ENDPOINT` signs for the public host, workers read over the internal one), CORS limited to the app origin; read-only, non-root, `cap_drop: ALL` containers; one-shot migrate (+ optional owner seed, refused in production with a default/weak password). `TRUST_PROXY_HOPS` makes per-client rate limits work behind Caddy + Next. Verified locally: 35/35 checks (TLS, headers, exposure, Secure cookies, signed upload/download, tampered signature 403, bucket not public, spoofed `X-Forwarded-For` ignored). Managed cloud services remain env-swappable |
| Self-host smoke test in CI | ✅ | `pnpm selfhost:smoke` / `.github/workflows/selfhost-smoke.yml`: builds all images, starts `deploy/compose.prod.yml` as its own `avs-smoke` project with throwaway secrets, runs `deploy/smoke/verify.sh` (35 checks: health, exposure, TLS + headers, cookies, signed media, private bucket, per-client limits), then removes the stack and its volumes. Catches images that build but cannot start (today's Prisma-client crash). Passes locally in about 2–3 min |
| Service images start (2026-12-04) | ✅ | API and worker images crashed at start (`@prisma/client did not initialize`): `pnpm deploy` dropped the generated client — now copied into each image. Migrate image (`packages/database/Dockerfile`) runs without network access. Video-worker image no longer installs Chromium (Remotion dropped) |
| Backups + tested restore | ✅ | `apps/ops` (`pnpm ops:drill`): pg_dump + bucket mirror with manifest → scratch-only restore (name guards) → verify migrations, approved-video and asset checksums, timed. Drill run locally: passes; a tampered object fails with exit 1. Provisioning of scheduled production backups stays environment-specific |
| Health checks, rollback, migration sequencing | ✅ | `/health`, `/ready`; migrations run before API deploy; images tagged by SHA |
| Dependency, container, secret scans | ✅ | `pnpm audit`, Trivy, gitleaks |
| Clear `pnpm audit --prod` findings (2026-12-04) | ✅ | 0 known vulnerabilities: Zod 3→4 (`z.record` key schemas; project patch rebuilt without defaults so a rename can't reset settings; friendlier messages), `@hookform/resolvers` 5, scoped overrides for postcss (via Next) and effect/deepmerge-ts (via Prisma config), OTel `sdk-trace` 3 |
| Accessibility pass (web) | ✅ | Skip link + focusable `main`; dialog traps Tab, closes on Escape, restores focus, ids via `useId`; field errors set `aria-invalid` + `aria-describedby` and are announced; progress bars have `role=progressbar`; error toasts assertive, others polite; visible focus ring on inputs, darker placeholder/error/toast colours for contrast; `prefers-reduced-motion`; every form control labelled; emoji decoration hidden. Preview player shows the revision's own captions (`GET /videos/:id/captions`, owner-scoped WebVTT as a `<track>`). Not yet checked with a screen reader |
| Malware scan of uploads (optional, free) | ✅ | ClamAV (`--profile scan`, `MALWARE_SCAN=clamav`). Confirmed uploads stay unusable (`scanStatus=PENDING`) until the `asset-scan` job streams them to clamd (`@avs/net` INSTREAM client). Infected → object deleted, `INFECTED`, audited; refused/unreachable → fails closed (`FAILED` after retries). Stock imports are scanned before storing; the Media Library shows scan status. Verified live: clean PNG, EICAR blocked + deleted, scanner outage then recovery |
| Rate limits, upload checks, prompt-injection defenses | ✅ | `rate-limit.ts`, upload validation, untrusted-input fencing |
| Retention / temp-media cleanup | ✅ | `apps/video-worker/src/retention.ts` on the `maintenance` queue (scheduled, replica-safe): unconfirmed uploads, media of unapproved superseded revisions (`Video.mediaPurgedAt`), expired OAuth states, dead sessions, stale temp dirs. Dry run until `RETENTION_ENABLED=true`; policy in `docs/runbooks.md` |
| Asset delete removes the stored object | ✅ | `assets.controller.ts` (object first, then row) |
| Account deletion / usage-event pruning | ✅ | `DELETE /users/me` (password + typed phrase, 202) → `account-deletion` job on `maintenance` (`apps/video-worker/src/account-deletion.ts`): objects under `<userId>/`, sources, user row (cascade). Login blocked and all sessions revoked at once. Usage events pruned after `RETENTION_USAGE_EVENT_DAYS` (400). Settings → Delete account. Cascade verified on live Postgres |
| End-to-end prompt→publish tests | ✅ | `apps/e2e` (`pnpm e2e`, plus the verified factual path in `factual.e2e.ts`; 15/15 locally): factual item blocked by the gate → fiction item (safety check required) → script → real FFmpeg render → download checksum → wrong-revision approval refused → approve → OAuth (PKCE) connect → publish without confirm refused → publish (idempotent) → the platform received exactly the approved bytes once → an edited re-render needs its own approval. Real YouTube adapter against a local fake Google (`YOUTUBE_FAKE_BASE_URL`, loopback only, refused in production). 7/7 pass locally in ~55 s; no tokens in logs or traces |
| Local browser smoke test (2026-12-04) | ✅ | login, project create, project + item voice picker, voice API validation/authz, asset upload → signed URL → delete (object gone), refresh rotation, sign-out revokes session, metrics endpoint. `turbo dev` now passes env through (`passThroughEnv`) so `METRICS_TOKEN` etc. reach the apps. Not covered: render (no host FFmpeg), ElevenLabs, YouTube |
| Incident / outage runbooks | ✅ | `docs/runbooks.md` |

---

## Critical end-to-end scenarios (§3)

| Scenario | Covered by |
| --- | --- |
| Unsupported claim blocks the gate | unit + API test + live E2E |
| Contradicted claim cannot be used | `decideClaimStatus` test, gate, live E2E |
| Fictional bedtime story | gate test (fiction path) |
| Mixed content verifies factual parts only | CREATIVE claims → NOT_APPLICABLE |
| Script edit changes factual meaning | claim edit resets status; scene narration edits on claim-linked scenes refused |
| Revision N approved, N+1 rendered | unit + API test |
| Multi-platform partial success | independent PublishJobs |
| Cross-owner access by guessed id | API tests (incl. scene assets and thumbnails); scene-asset case verified live |
| Full E2E on a live stack | ✅ `apps/e2e` (`pnpm e2e`, 15 checks, ~85 s): fiction → render → approve → publish, and the factual path (`factual.e2e.ts`) |
| Factual video end-to-end (verified claims → script → render) | ✅ live E2E: research → gate blocked → contradicted → human review (audited, not overridden) → verified → finalize → script cites only verified claims → render |
| Children's educational content | ✅ live E2E: one publisher → `PARTIALLY_VERIFIED`, a second independent publisher → `VERIFIED` |
| Product / motorcycle review (time-sensitive) | ✅ live E2E: old source → `OUTDATED`, recent source → `VERIFIED` |
