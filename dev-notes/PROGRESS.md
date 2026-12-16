# PROGRESS.md — pi-forgery

## Current State
- **Project:** pi-forgery
- **Started:** 2026-06-15
- **Current Phase:** 3 (Engineer) — complete; ongoing maintenance + feature PRs
- **Status:** v0.5.4 (released 2026-12-15)
- **Repo:** https://github.com/Dream-Pixels-Forge/pi-forgery
- **Recent PRs:** #57–#63 (parallel-agent/widget fixes, quality-runner rename, dist bundle, CI gates, releases v0.5.2–v0.5.4)

> The "Active Tasks" list below is a historical log of past sessions, kept as-is.
> Current truth lives in `CHANGELOG.md` and the release history.

## Phase Completion
- [x] Phase 0: Bootstrap (GOAL.md written)
- [x] Phase 1: Brainstorm (archived from source study)
- [x] Phase 2: SPEC.md + DECISIONS.md written
- [x] Phase 3: Engineer (implementation complete)

## Active Tasks
- All implementation tasks S1–S10 done, plus v0.2.0 (status line, footer,
  dashboard) via PR #2. 81 unit tests green, typecheck green,
  extension loads in a real `pi` session.
- New: terminal image + video display (Kitty graphics protocol) — `pi.showImage`,
  `pi.showImages`, `pi.showVideo` host calls + `/forgery image <path>`,
  `/forgery video <path>` commands. Video uses ffmpeg frame extraction.
- Fixed: footer not updating — live context/model/effort reads, live snapshot
  clock, no-op writes stay silent, 1s heartbeat ticks elapsed time during a run.
- Fixed: footer `compacts`/`issues`/`PRs`/`CI` segments now have live sources
  (store.compact, GitHubStatsReader via `gh` CLI).
- Fixed: footer/widget restyle on theme switch — `Theme` is now a live getter.
- Fixed: `store.compact(runId)` now auto-triggered when context usage > 85%
  (60s cooldown to prevent refresh loops).
- Improved: `forgery_exec` output renders in a box-drawing border with run ID,
  status, duration, per-call breakdown (ref · status · duration · tokens · cost),
  and result/error sections.
- Improved: version bumped to 0.4.0 (root) / 0.3.0 (extension).
- Improved: terminal image protocol override — `PI_IMAGE_PROTOCOL=kitty|iterm2|none|auto`
  env var + `/forgery image-protocol` command for runtime control.
- Fixed: terminal image/video rendering now uses `ctx.ui.custom()` + `@earendil-works/pi-tui`
  `Image` component instead of raw `process.stdout.write()`. Images survive TUI re-renders
  and integrate properly with Pi's terminal management (Goal 19).
- Improved: terminal image protocol auto-detection — when `COLORTERM=truecolor` + TTY,
  Kitty graphics protocol is auto-enabled without requiring `PI_IMAGE_PROTOCOL` env var
  or `/forgery image-protocol` command (Goal 20).

## Verification (as of v0.5.4)
- Typecheck: `pnpm typecheck` (`npx tsc --noEmit`, strict, no `skipLibCheck`) → exit 0.
- Tests: `pnpm test` (`npx tsx --test tests/*.test.ts`) → 526/526 pass, 0 skipped.
- Build: `pnpm run build` → single-file esbuild ESM bundle at `dist/index.js`, importable under plain Node (gate: `pnpm run verify:dist`).
- Install: `pnpm run verify:install` → real `pi install` + offline RPC session, factory runs (CI gate on every PR).

## Decisions Made
- 2026-06-15: Adopt the local DPF extension layout `extensions/forgery/index.ts`
  + its own `package.json` (`pi.extensions` → `./index.ts`), matching
  pi-songsy/pi-prides rather than a compiled `dist/extension-bootstrap.js`
  compiled-package layout. Rationale: matches sibling repos, no esbuild needed.
- 2026-06-15: TypeScript-only execution kernel. Programs run as an async IIFE
  via `new Function` with a validated `pi`/`agents` host proxy. No QuickJS/Monty.
- 2026-06-15: Footer surface = custom `ctx.ui.setFooter` component PLUS the
  `ctx.ui.setStatus("forgery", …)` slot so the built-in footer also shows it.
- 2026-06-15: Host shell/file calls use `node:child_process` + `node:fs`
  (the public `ExtensionContext` has no `exec` method — confirmed against the
  pi-coding-agent .d.ts).
- 2026-06-29: Terminal image display via Kitty graphics protocol
  (`encodeKitty`/`encodeITerm2` from `@earendil-works/pi-tui`, PNG transcoding
  via `convertToPng` from `@earendil-works/pi-coding-agent`). Writes escape
  sequences to `process.stdout` like claude-show-your-work; text fallback via
  `imageFallback` when the terminal lacks inline image support.
