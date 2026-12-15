# Changelog

All notable changes to pi-forgery are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
