# Changelog

All notable changes to pi-forgery are documented in this file.

## [0.5.5] — 2026-12-16

### Fixed
- A finished run no longer stays in the footer forever: the custom footer's run segment and the compact status mirrored into Pi's built-in footer both follow the same retention window as the widget (`ui.retainMs`, default 30 s) — visible while running, kept briefly after finishing (so a stop reason stays readable), then hidden. Previously the completed-run summary and its agent counts were stuck on screen until the next run

## [0.5.4] — 2026-12-15

### Added
- Two new CI gates for the shipping artifacts: `verify:dist` imports `dist/index.js` under plain Node and asserts the extension registers `forgery_exec`, the `/forgery` command, both shortcuts, and the lifecycle hooks; `verify:install` runs the real `pi install` into a throwaway agent dir and starts an offline `pi --mode rpc` session from a clean project dir, asserting the extension factory actually ran (no API key or network needed). Both run on every PR and push to `main`; the dist check also runs on tag releases


The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.5.3] — 2026-12-15

### Fixed
- `npm run build` now produces a single-file esbuild ESM bundle at `dist/index.js` with NodeNext extension resolution, so the dist bundle is directly importable under plain Node (previously `tsc` emitted one file per module with extensionless imports and a flat layout that Node ESM could not resolve; the extension only worked through Pi's jiti loader)

## [0.5.2] — 2026-12-15

### Fixed
- Agent quality gates no longer reject valid work: fenced / prefixed JSON is now extracted before schema checks, `"not implemented"` is no longer treated as a hallucination marker, and an empty array (e.g. a clean review with zero issues) passes the completeness gate unless the schema sets `minItems`
- The dev loop parses each phase's structured JSON (from the template schema) so its quality checks evaluate real data instead of failing every phase on a missing `structuredOutput`; when a phase outputs prose, the checks fall back to text heuristics instead of failing
- Missing assistant results now report the Pi stderr tail instead of a bare `no assistant result` message, so subprocess failures are diagnosable
- The activity widget now hides after a finished run's retention window instead of staying on screen forever: the heartbeat re-evaluates visibility while idle, and a hide/show repaints the TUI
- `forgery_exec` now forwards `display: { name, description }` to the activity store, so a run gets its requested title instead of always showing the default
- UI settings from config (`widget`, `footer`, `maxRows`, `retainMs`, `animations`, `lines`, `compactMax`) are applied at session start; previously they were ignored. Set `ui.retainMs: 0` to hide the widget as soon as a run ends
- `agents.runParallel` (and the other specialist agents) now return the id the runner actually registered, so each worker reaches the activity store and shows up in the widget/dashboard — including failed and aborted attempts
- Parallel and pipeline results include each worker's error and gate failures, so a failed worker is diagnosable instead of just `status: "failed"`
- The activity widget shows `forgery workers` for a default-named run instead of repeating the product name as `forgery forgery`; custom run names are unchanged

### Changed
- Simplified naming: `enhanced-runner` is now `quality-runner` (`QualityAgentRunner`, `runAgent`, `createQualityAgentRunner`, `AgentRunRequest`/`AgentRunResult`), and all agent labels are the bare roles — `coder`, `reviewer`, `security`, … — including dev-loop phases and `devloop.*` host calls, which no longer say `enhanced-*`, `devloop-*`, or `reviewer-iter1`
- Specialist workers are labelled by their template (`coder`, `reviewer`, …) rather than `enhanced-coder`
- The `forgery_exec` tool description and prompt guidelines now list the specialist refs, `agents.runParallel`/`agents.runPipeline`, and the `display` parameter

## [0.5.1] — 2026-12-15

### Fixed
- Widget agent rows use the card's last column instead of leaving it blank, and drop `turns`/`calls` at narrow widths so the activity text stays readable (goal 41 follow-ups)
- The release workflow can publish a GitHub Release again: the job was missing `contents: write` and had failed with 403 on every tag since v0.4.0
- The docs site deploys again on `main`; GitHub Pages had never been enabled for the repository

### Changed
- The release workflow can republish an existing tag on demand, and refuses a tag that does not exist
- Goal 16 and goal 41 are closed out with evidence, including three-agent dashboard captures at 80 and 120 columns; `CONTEXT.md` now names the current version

## [0.5.0] — 2026-12-12

### Added
- Agent timeline in the `/forgery` dashboard (`w` key), showing when each agent ran (SG-28)
- Agent controls in the `/forgery` dashboard: `s` stops, `r` retries and `/` filters agents (SG-29)

### Changed
- `agents.maxConcurrent` in the config now sets how many agents run at once; it was always 4
- Dashboard, widget and footer accuracy overhaul: one usage source, width-based columns, failures first, one keymap (goal 41)
- The dashboard hides the turns and calls columns below 90 columns
- Known Claude models show a readable name such as "Opus 5.5"; other models show their full id
- Development dependencies updated to Pi 1.9.1

### Fixed
- Agents run in parallel up to the limit instead of one at a time
- Host calls are refused once a run is aborted
- Dashboard frame and time column stay intact on narrow terminals
- Costs under one cent are no longer cut off, and a narrow footer shortens the active run instead of dropping it
- Project config can set a value back to its default; invalid values keep the global setting; guardrails can only be tightened
- The bash guardrail also covers `pi.exec`, `git push --force`, `mkfs.*` and redirects into system folders
- Retrying an agent sends its full task; an agent that cannot be spawned is shown as failed
- Agent calls left unawaited when a run is aborted no longer raise an unhandled rejection
## [0.4.1] — 2026-11-24

### Added
- `/forgery distill` CLI subcommand — mine completed runs for repeated host-call patterns (n-grams) directly from the terminal, with optional `min-occurrences`, `window-days`, and `n` args (Goal 38)
- `CONTEXT.md` — shared language / ubiquitous language for the extension (AGENTS.md mandate)

### Fixed
- Issue #27: connect budget config, accounting, and execution abort — single shared `CostManager` injected across basic/enhanced/dev-loop/routing/UI paths; provider-total-aware cost accounting; hard-budget abort callback with pre-spawn checks; `forgery_exec` aborts at the hard budget and prevents the next spawn
## [0.4.0] — 2026-11-24
### Added
- `forgery_exec` programmable tool + one-shot agent runs (`agents.run`)
- Live activity widget (above editor) + status-line footer
- Full-screen `/forgery` dashboard (Activity + Settings views)
- Activity query host calls (`activity.snapshot`, `activity.runs`, `activity.agents`, `activity.subgoals`)
- Dry-run / validation-only mode (`dryRun`)
- Activity export & replay (`activity.export`, `activity.import`)
- Non-Anthropic cache pricing (OpenAI + Google)
- Workflow chain (`workflow.chain`) + pause/abort gates
- Budget circuit breaker (warn at 80%, hard-stop at 100%)
- Agent model routing (`agents.route`)
- Subgoal progress tracking across UI
- Terminal image/video display (Kitty graphics protocol)
- Durable cross-session persistence (auto save/load activity snapshot)
- Cross-session persistence auto-load on `session_start`, auto-save on `session_shutdown`
