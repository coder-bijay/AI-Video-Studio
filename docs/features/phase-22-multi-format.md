# Phase 22: One revision in several formats

**Status:** In review · **Branch:** `feature/multi-format-revisions` · **Depends on:** 9, 10, 12

A revision can now carry extra formats besides its main file: for example a 9:16 Short plus a 16:9
YouTube cut. They are rendered from the same timeline in one job and approved in one decision, so
approving or publishing one format never withdraws another (decision 20, option a).

## Tasks

- [x] **P22-DB-01** New `VideoFormat` table (one row per extra format of a video: preset, size, file,
      poster, SHA-256, duration, technical checks). `Approval.formatChecksums` records the checksum of
      every file the decision covered; `PublishJob.format` records which file a post sends.
- [x] **P22-BE-01** `POST …/render` takes `extraOutputs` (up to 3 other presets; not the main one, no
      repeats). The worker renders every format, runs the same technical checks on each and stores them
      with the revision. A new render still replaces all formats and withdraws the old approval.
- [x] **P22-BE-02** A revision is reviewable only when every requested format exists and passed its
      checks. Approval verifies every stored file and records all checksums.
- [x] **P22-BE-03** Each publish destination may name a `format`. The API refuses unknown formats
      (409 `FORMAT_NOT_FOUND`) and files that differ from the approved checksum (409 `APPROVAL_STALE`);
      the publishing worker checks the same before uploading the chosen file.
- [x] **P22-FE-01** Render form: "Also render" checkboxes; video page: a download link per format;
      publish panel: a "Video file" choice per destination when the revision has formats.

## Tests

- Worker: extra formats rendered and stored for the same revision.
- API: render settings validation, approval covers every format, per-destination format and stale checks.
- Publishing worker: the chosen format is uploaded; a changed file is refused.
