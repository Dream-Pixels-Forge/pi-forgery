# Goal 41 — UI/UX accuracy & display plan

Status: IMPLEMENTED. First goal-met audit (2026-12-12, f87d04e): NOT-MET. Findings fixed in PR #45; second independent audit (PR #46, 5d643a5): MET, minor findings fixed in the same PR (`tests/audit-46-followups.test.ts`). Checked in a live Pi session at 40/80/120 columns through text captures. Renderer captures with three parallel agents at 80/120 columns are committed under `dev-notes/evidence/goal-41/` (frame invariant asserted, not a live TUI screenshot); the by-eye sign-off of the `D` gate is still a human task. Evidence: golden renders in `tests/fixtures/ui/`.
Rule for every item: write/update the golden or unit test first (RED), then fix.

## A. Display defects (visible today in goldens)

| # | Defect | Evidence | Fix |
|---|--------|----------|-----|
| A1 | Dashboard frame overflows: every row ends in `…`, right border never drawn | `dashboard-*-{40,80,120}.txt` | Compute inner width as `width - 2 (borders) - 2 (padding)`; pad/truncate with `visibleWidth`, never `.length` |
| A2 | Bottom border uses `╭` instead of `╰`/`╯` | last line of every dashboard golden | Separate `bottomBorder()`; golden asserts corners |
| A3 | Redundant/leaky ANSI (`\e[37m\e[32m✓`, `\e[90m\e[90m⬤`) | five-mixed-agents | Single `style(token, role)` helper; strip nested opens; test "no SGR immediately followed by another SGR" |
| A4 | Meaningless `⬤` header in status column | all agent tables | Blank header for the icon column |
| A5 | Narrow widths truncate *every* column (`activ…`, `[queu…`) | `*-40.txt` | Priority-based column dropping: at <60 cols show icon·name·status·time only; <90 drop turns/calls |
| A6 | Run title repeated 3× (tab, header, summary) | five-mixed-agents | Tab strip only when >1 run; header shows title once |
| A8 | Widget time column cut to `<…` at every width | `widget-*` goldens | Size time column to `formatDuration` max width (5) |
| A7 | Two spinner frames in one paint (`⠋` vs `⠹`) | five-mixed-agents | One `spinnerFrame(now)` per render pass, passed down |

## B. Accuracy defects (numbers that lie)

| # | Defect | Evidence | Fix |
|---|--------|----------|-----|
| B1 | Summary `5 agents (1⠹ 1○ 1✓ 1✗)` sums to 4 — `stopped`/`timed_out`/`unavailable` not counted | five-mixed-agents | Summary derived from one exhaustive `countByStatus` (TS `satisfies Record<Status,…>`); invariant test: sum == total |
| B2 | Footer says `0 calls · 0 tok` while 5 agents run | `footer-five-mixed-agents-*` | Footer aggregates calls + agent tokens/cost from the store, same source as dashboard |
| B3 | Model id mangled: `claude opus 5 5` | all footers | `formatModel()` maps known ids → "Opus 5.5", fallback to raw id unchanged (never replace `-` with spaces blindly) |
| B4 | Tokens/cost `—` for every agent even when usage known | dashboard tables | Show `…` while running, value when `usage` present, `—` only when truly unavailable; test each state |
| B5 | Durations `<1s` frozen for running agents | all | Running rows use `now - startedAt` from the shared render clock |
| B7 | Widget title still reads `0 calls` (own summary path, not `formatStatusMetrics`) | `widget-*` goldens | Route widget title through `summarizeStatus`/`formatStatusMetrics` |
| B6 | Call/agent status could be mis-attributed (fixed in runtime by shared call ids, commit 6920c74) | — | Add a dashboard golden with parallel `pi.*` + `agents.*` calls to lock it |

## C. UX improvements

1. **Abort feedback** — when Esc/timeout aborts, show `⊘ stopping…` until child processes exit, then `⊘ stopped (n agents killed)`. Uses the new signal plumbing.
2. **Failure first** — failed agents sort to top; error line (first 1 line of `error`) shown inline under the row, full text in details drawer.
3. **Budget visibility** — footer shows `$spent / $budget` with colour at 80 % (warn) and 100 % (hard).
4. **Empty/idle states** — explicit copy ("No runs yet — forgery_exec activity appears here") instead of blank panes.
5. **Help overlay** generated from the real keymap so `?` can never drift from bindings.
6. **Accessibility** — every status has a glyph *and* a word in details; never colour-only; respects `NO_COLOR`.

## Follow-ups

Both closed on 2026-12-15 — tests in `tests/widget-columns.test.ts`, fix in
`src/ui/format.ts` (`agentRowCols`):

- ~~Widget agent rows leave one trailing blank column before the right border.~~
  The flex-column budget double-counted the activity placeholder, so every row
  ended one cell short and `panel` padded it. The reclaimed column now goes to
  the activity text.
- ~~Widget at 40 cols still truncates activity text to keep calls/turns.~~ Rows
  that carry turns/calls now need 14 columns of activity; below that those
  columns are dropped first, like the dashboard does under 90 columns. At 40
  cols `[que…` became `[queued]`, `read…` became `reading src/aut…`, and the
  elapsed time still survives.

## D. Verification gates

- Golden matrix stays at widths 40/80/120; add 60 and a `NO_COLOR` variant.
- New invariant tests: frame width == terminal width for every line (via `visibleWidth`); status counts sum to total; no nested SGR.
- Manual check: run `/forgery` in a real Pi session with 3 parallel agents, screenshot at 80 and 120 cols, compare with goldens. Renderer captures for both surfaces (dashboard 80/120, widget 40/80/120) are committed in `dev-notes/evidence/goal-41/`; the by-eye pass is still a person's job.

## Order

B1 → B2 → B3 (accuracy, small) → A1/A2 (frame) → A5 (responsive) → A3/A4/A6/A7 → B4/B5 → C1–C6.
Each item is its own `fix/` or `feat/` branch + PR; goal-met audit before marking done.
