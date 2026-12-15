# Goal 41 — dashboard evidence

Renderer captures of the `/forgery` dashboard with **three parallel agents** at
80 and 120 columns, taken 2026-12-14 against `main` (`b4ce945`).

| File | What it shows |
| --- | --- |
| `dashboard-3-agents-80.txt` / `.png` | 80 cols: turns and calls columns dropped, time column intact |
| `dashboard-3-agents-120.txt` / `.png` | 120 cols: turns, calls, tokens, cost and time all visible |
| `widget-3-agents-40.txt` / `.png` | 40 cols: turns/calls dropped, activity readable, time intact — the 0.5.1 fix |
| `widget-3-agents-80.txt` / `.png` | 80 cols: turns, calls, tokens and time |
| `widget-3-agents-120.txt` / `.png` | 120 cols: same columns, wider activity |

The `.txt` captures are ANSI-stripped; the `.png` files are rendered from them.
Both widths assert the goal-41 frame invariant — every line is exactly the
terminal width in cells — and `render-evidence.ts` exits non-zero if not.

## Regenerate

Run from the repository root:

```sh
npx tsx dev-notes/evidence/goal-41/tools/render-evidence.ts
python3 dev-notes/evidence/goal-41/tools/text-to-png.py   # needs Pillow + fontTools
```

## Provenance and limits

- The captures come from the real `ForgeryDashboard` component (the same
  renderer the TUI mounts) fed by a real `ForgeryActivityStore`, not a
  hand-written string fixture.
- They are **not** a screenshot of a live Pi session. Goal 41's `D` gate asks
  for a by-eye check of `/forgery` in a real session at 80 and 120 columns
  with three parallel agents; these captures cover the visual comparison, and
  the human sign-off remains outstanding.
- Frame width, column dropping, status counts, tokens/cost and durations are
  the values the dashboard computes, so a regression here is a real regression.
