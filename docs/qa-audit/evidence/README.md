# Evidence

- `*.log`: raw output of every test run (unit/integration suites, smoke, scenarios, edges, audit harness, UI pass), before and after the fixes.
- `audit-results.json`: every audit-harness check with status and detail (regression run).
- `auto-intent.json`, `auto-script.json`, `reference-analysis.json`, `footage-frames.json`: data behind E2E-01 and E2E-03. Signed file-link tokens are replaced by `<signed-link-token>`.
- `media-probes/`: FFprobe output and subtitles of the rendered videos.
- `screenshots/`: a few UI pass screenshots after the layout fixes.

The rendered MP4 files are kept in the project files (`qa-audit/`), not in the repository.
