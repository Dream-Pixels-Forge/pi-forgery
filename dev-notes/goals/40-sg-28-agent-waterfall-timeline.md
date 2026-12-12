# Goal: SG-28 — Visual Timeline / Waterfall View for Parallel Agents

## Objective
Add a timeline / Gantt-style waterfall toggle to the `/forgery` dashboard so users can see concurrency, execution overlap, and bottleneck agents across parallel workflows (e.g. `agents.runParallel`, 6-lens brainstorm, dev loops). Toggled with the `w` key.

## Context
SG-28 is a planned UI subgoal (P2). `formatTimelineBar` already exists in `src/ui/format.ts` — it renders a single agent's execution interval as `[░░███░░]` relative to a run span. What's missing:
- Dashboard state for timeline mode (on/off)
- `w` keybinding to toggle timeline mode
- A timeline render path in `ForgeryDashboard` that computes relative start/duration per agent and stacks the bars
- Tests covering timeline bar generation and dashboard timeline rendering

## Deliverables
- [x] Dashboard state: `timelineMode` boolean (default off)
- [x] Dashboard keybinding: `w` toggles `timelineMode`
- [x] Dashboard `#renderTimeline(width, focus, snap, theme)` — stacks `formatTimelineBar` bars per agent with labels, handles empty/running agents
- [x] Dashboard `#renderActivity` switches to timeline render when `timelineMode` is on
- [x] Tests: `tests/format.test.ts` timeline bar unit tests; `tests/render.test.ts` dashboard timeline rendering tests
- [x] All existing tests still pass (no regressions)

## Definition of Done
- [x] `npx tsc --noEmit` → exit 0
- [x] `npx tsx --test tests/*.test.ts` → all pass, 0 fail, 0 skip
- [x] `npm run build` → exit 0
- [x] `w` key toggles between table view and timeline waterfall view in dashboard
- [x] Timeline bar positions correspond accurately to relative start times and durations
- [x] Works cleanly across runs with 2 to 20+ parallel agents

## Verification Steps
1. Add `timelineMode` state + `w` keybinding to ForgeryDashboard
2. Add `#renderTimeline` render path
3. Wire into `#renderActivity`
4. Write tests (format timeline bar + dashboard timeline render)
5. `npx tsc --noEmit` → exit 0
6. `npx tsx --test tests/*.test.ts` → all pass
7. `npm run build` → exit 0

## Anti-Drift Rules
- Only add SG-28 timeline mode; do not refactor existing table view rendering.
- Reuse existing `formatTimelineBar` — do not reimplement bar math.
- Timeline only shows agents belonging to the focused run.
- Running agents (no finishedAt) use `snap.now` as their end.
- No new dependencies.

## Estimated Effort
Medium: ~2-3 hours.
