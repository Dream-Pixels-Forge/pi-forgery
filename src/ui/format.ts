/**
 * pi-forgery — pure text presenters.
 * No host, no theme. Every function here returns a plain string so it is
 * trivially unit-testable and usable from both TUI components and CLI.
 */

import { homedir } from "node:os";
import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import type {
  ForgeryAgentRecord,
  ForgeryActivityStatus,
  ForgeryRunStatus,
  ForgerySnapshot,
  ForgerySubgoal,
} from "../activity/types";
import { sliceByColumn, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

/** 1234 → "1.2k", 123000 → "123k", 1000000 → "1M", <1000 → raw digits. */
export function formatTokens(count: number | null | undefined): string {
  if (count === null || count === undefined) return "—";
  if (count < 1000) return String(count);
  const k = count / 1000;
  if (k < 1000) return `${k.toFixed(1).replace(/\.0$/, "")}k`;
  const m = count / 1_000_000;
  return `${m.toFixed(1).replace(/\.0$/, "")}M`;
}

/** Braille spinner frames cycled to animate a "working" run/agent. */
export const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** Every status value rendered across widget, footer, dashboard and status string. */
export type UiStatus =
  | ForgeryAgentRecord["status"]
  | ForgerySubgoal["status"]
  | ForgeryRunStatus
  | ForgeryActivityStatus;

/**
 * Single source of truth for status glyph + color. `satisfies` makes adding a
 * new status to the unions a compile error until it is styled here.
 */
export const STATUS_STYLE = {
  queued: { glyph: "○", token: "dim" },
  pending: { glyph: "○", token: "muted" },
  running: { glyph: "⠋", token: "accent", animated: true },
  blocked: { glyph: "⊘", token: "warning" },
  completed: { glyph: "✓", token: "success" },
  failed: { glyph: "✗", token: "error" },
  timed_out: { glyph: "⏱", token: "error" },
  cancelled: { glyph: "■", token: "muted" },
  stopped: { glyph: "⏹", token: "muted" },
  unavailable: { glyph: "⚠", token: "warning" },
} as const satisfies Record<
  UiStatus,
  { glyph: string; token: ThemeColor; animated?: boolean }
>;

/** Selectable icon sets. The default `unicode` set uses only width-1 glyphs
 *  (no ambiguous emoji such as 📁). `icons(name)` resolves a set by name. */
export interface IconSet {
  running: string;
  done: string;
  failed: string;
  stopped: string;
  queued: string;
  folder: string;
  branch: string;
  spinner: string[];
}

export const ICONS: Record<"unicode" | "ascii" | "nerd", IconSet> = {
  unicode: {
    running: "●",
    done: "✓",
    failed: "✗",
    stopped: "■",
    queued: "○",
    folder: "▸",
    branch: "⎇",
    spinner: ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
  },
  ascii: {
    running: "*",
    done: "+",
    failed: "x",
    stopped: "#",
    queued: ".",
    folder: ">",
    branch: "@",
    spinner: ["|", "/", "-", "\\"],
  },
  nerd: {
    running: "",
    done: "",
    failed: "",
    stopped: "",
    queued: "",
    folder: "",
    branch: "",
    spinner: ["", "", "", "", "", ""],
  },
} as const;

/** Resolve an icon set by name (default `unicode`). */
export function icons(name: "unicode" | "ascii" | "nerd" = "unicode"): IconSet {
  return ICONS[name];
}

/** Glyph for a status from the active icon set, falling back to STATUS_STYLE. */
export function statusGlyphFromSet(
  status: UiStatus,
  iconSet: IconSet,
  frameIndex: number,
): string {
  const style = STATUS_STYLE[status];
  if (status === "running") return iconSet.spinner[frameIndex % iconSet.spinner.length];
  switch (status) {
    case "queued":
      return iconSet.queued;
    case "completed":
      return iconSet.done;
    case "failed":
      return iconSet.failed;
    case "cancelled":
    case "stopped":
      return iconSet.stopped;
    default:
      return style.glyph;
  }
}

/** Frame index for the running spinner at wall-clock time `now` (80 ms per frame). */
export function frameAt(now: number): number {
  return Math.floor(now / 80) % SPINNER_FRAMES.length;
}

/** Colored status glyph, animated when the status is "running" and animations are on. */
export function renderStatus(
  theme: Theme,
  status: UiStatus,
  frameIndex: number,
  animated = true,
): string {
  const style = STATUS_STYLE[status];
  const glyph =
    status === "running" && animated
      ? SPINNER_FRAMES[frameIndex % SPINNER_FRAMES.length]
      : style.glyph;
  return theme.fg(style.token, glyph);
}

/** Animated status glyph: running → next spinner frame, else the static glyph. */
export function animatedStatusGlyph(status: UiStatus, frameIndex: number): string {
  if (status === "running") return SPINNER_FRAMES[frameIndex % SPINNER_FRAMES.length];
  return STATUS_STYLE[status].glyph;
}

/** Format a dollar amount. Undefined/0 → "—". */
export function formatCost(cost: number | null | undefined): string {
  if (cost === null || cost === undefined || cost === 0) return "—";
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  if (cost < 1) return `$${cost.toFixed(2)}`;
  return `$${cost.toFixed(1)}`;
}

/** Shorten a working directory to its short name: `$HOME` → `~`,
 *  any other path → just its last component (e.g. `/…/Dev/extension` → `extension`).
 *  Trailing slashes are ignored; `/` is returned as-is. */
export function shortenCwd(cwd: string): string {
  const home = homedir();
  if (cwd === home) return "~";
  const base = cwd.split("/").pop() ?? "";
  return base === "" ? cwd : base;
}

/** Milliseconds → "3m12s", "45s", "1h20m", "—" when undefined. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || ms < 0) return "—";
  if (ms < 1000) return "<1s";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 > 0 ? `${m}m${s % 60}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 > 0 ? `${h}h${m % 60}m` : `${h}h`;
}

/** Elapsed time for an agent: frozen at finishedAt when done, else now - startedAt. */
export function agentElapsed(
  agent: Pick<ForgeryAgentRecord, "startedAt" | "finishedAt"> & { status?: ForgeryAgentRecord["status"] },
  now: number,
): number | undefined {
  // Waiting for a slot is not run time: the clock starts with the agent.
  if (!agent.startedAt || agent.status === "queued") return undefined;
  return (agent.finishedAt ?? now) - agent.startedAt;
}

/** Context usage percent → "42%" or "—". */
export function formatPercent(p: number | null | undefined): string {
  if (p === null || p === undefined) return "—";
  return `${Math.round(p)}%`;
}

/** Mini progress bar: "▰▰▰▱▱" for completed/total over `cells` cells. Empty when total is 0/undefined. */
export function progressBar(
  completed: number | undefined,
  total: number | undefined,
  cells = 5,
): string {
  if (!total || total <= 0) return "";
  const ratio = Math.min(1, Math.max(0, completed ?? 0) / total);
  const filled = Math.round(ratio * cells);
  const empty = cells - filled;
  return "▰".repeat(filled) + "▱".repeat(empty);
}

/** Effort as a 3-dot meter: `●○○` low, `●●○` medium, `●●●` high.
 *  Unknown effort values render nothing. */
export function effortMeter(effort: string | null | undefined): string {
  if (effort === null || effort === undefined) return "";
  switch (effort) {
    case "low":
      return "●○○";
    case "medium":
      return "●●○";
    case "high":
      return "●●●";
    default:
      return "";
  }
}

/** Display name for a model id: known Claude ids become "Opus 5.5"; any other
 *  id is returned unchanged, never guessed at (goal 41 B3). */
export function formatModel(modelId: string): string {
  const id = modelId.replace(/^anthropic\//, "").replace(/-\d{8}$/, "");
  const m =
    /^claude-(?<family>[a-z]+)-(?<major>\d+)(?:-(?<minor>\d{1,2}))?$/.exec(id) ??
    /^claude-(?<major>\d+)(?:-(?<minor>\d{1,2}))?-(?<family>[a-z]+)$/.exec(id);
  if (!m?.groups) return modelId;
  const { family, major, minor } = m.groups;
  return `${family[0].toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ""}`;
}

/** Render one agent as aligned columns: glyph · name · activity · calls · tokens · time.
 *
 * Layout (responsive — columns drop right-to-left as width shrinks):
 *   ▌ ⠹ ┌─ agent-name   doing something…         t3  12  1.2k   3s
 *   ▌ ✗ └─ child-agent  [error: timed out]        t1   4   800  1m2s
 *
 * Improvements over v1:
 *   - Tree connectors rendered per depth (├─ / └─ for siblings)
 *   - Error text shown in `error` color when status is failed/timed_out/stopped
 *   - Status badge chip for non-running states: "[failed]", "[queued]"
 *   - `name` column grows up to 20 chars (was capped at 12)
 *   - Activity column shows first 60 chars (was 44)
 *   - Completed rows dim the whole line (unchanged, but now includes error)
 */

/** Format recent tool call breadcrumbs: e.g. "[grep] ▸ [read: auth.ts] ▸ [edit: auth.ts]" */
export function formatToolBreadcrumbs(
  theme: Theme,
  calls: Array<{ tool: string; target?: string; status?: "running" | "done" | "failed" }>,
  maxWidth: number,
): string {
  if (calls.length === 0) return "";
  const parts: string[] = [];
  for (const c of calls) {
    const label = c.target ? `${c.tool}: ${c.target}` : c.tool;
    const color = c.status === "failed" ? "error" : c.status === "running" ? "accent" : "dim";
    parts.push(theme.fg(color, `[${label}]`));
  }
  const sep = theme.fg("dim", " ▸ ");
  // Try joining all, then progressively drop earliest if exceeding maxWidth
  for (let i = 0; i < parts.length; i++) {
    const candidate = parts.slice(i).join(sep);
    if (vw(candidate) <= maxWidth || i === parts.length - 1) {
      return fit(candidate, maxWidth);
    }
  }
  return fit(parts[parts.length - 1], maxWidth);
}


/**
 * Render a visual timeline / Gantt bar representing an agent's execution interval
 * within a total run span (runStart -> runEnd).
 */
export function formatTimelineBar(
  agentStart: number,
  agentEnd: number,
  runStart: number,
  runEnd: number,
  cells: number = 24,
): string {
  if (cells <= 0) return "";
  const span = Math.max(1, runEnd - runStart);
  const relStart = Math.max(0, Math.min(1, (agentStart - runStart) / span));
  const relEnd = Math.max(relStart, Math.min(1, (agentEnd - runStart) / span));

  const startIdx = Math.floor(relStart * cells);
  const endIdx = Math.max(startIdx + 1, Math.min(cells, Math.ceil(relEnd * cells)));

  const before = "░".repeat(Math.min(cells, startIdx));
  const active = "█".repeat(Math.max(0, Math.min(cells - startIdx, endIdx - startIdx)));
  const after = "░".repeat(Math.max(0, cells - (before.length + active.length)));

  return `[${before}${active}${after}]`;
}

/** Tokens/cost cells for one agent (goal 41 B4). Tokens are input+output,
 *  matching `summarizeStatus`. Usage known → value; still active with no
 *  usage yet → "…"; finished with no usage → "—". */
export function agentUsageCells(agent: {
  status: string;
  usage?: { input?: number; output?: number; cost?: number };
}): { tokens: string; cost: string } {
  const pending = agent.status === "running" || agent.status === "queued" ? "…" : "—";
  const u = agent.usage;
  const hasTokens = u?.input !== undefined || u?.output !== undefined;
  return {
    tokens: hasTokens ? formatTokens((u?.input ?? 0) + (u?.output ?? 0)) : pending,
    // A known cost of zero is a value, not "unavailable".
    cost: u?.cost === undefined ? pending : u.cost === 0 ? "$0.00" : formatCost(u.cost),
  };
}

export function agentRowCols(
  theme: Theme,
  agent: ForgeryAgentRecord,
  width: number,
  frame: number,
  opts: {
    /** Tree indent depth (0 = root). */
    depth?: number;
    /** Whether this node is the last sibling in its parent's children list (affects connector). */
    isLast?: boolean;
    /** Show the selection gutter marker. */
    selected?: boolean;
    /** Spinners on/off. */
    animations?: boolean;
    /** Clock for elapsed time. */
    clock?: () => number;
  } = {},
): string {
  const { depth = 0, isLast = true, selected = false, animations = true, clock = Date.now } = opts;

  const glyph =
    agent.status === "running"
      ? renderStatus(theme, agent.status, frame, animations)
      : colorStatus(theme, agent.status);

  const gutter = selected ? theme.fg("accent", "▌") : " ";

  // Build tree indent: each level adds 2 spaces of prefix, then connector.
  const indent = depth > 0
    ? `${"  ".repeat(depth - 1)}${isLast ? "└─" : "├─"} `
    : "";

  const rawName = `${indent}${agent.name}`;

  // Activity / error text
  const isErrored =
    agent.status === "failed" ||
    agent.status === "timed_out" ||
    agent.status === "stopped";

  let activityText: string;
  if (isErrored && agent.error) {
    activityText = theme.fg("error", oneLine(agent.error));
  } else if (agent.recentCalls && agent.recentCalls.length > 0) {
    // When recent breadcrumbs exist, render formatted breadcrumb stream
    activityText = formatToolBreadcrumbs(theme, agent.recentCalls, Math.max(12, width - 40));
  } else if (agent.current) {
    activityText = theme.fg("dim", oneLine(agent.current));
  } else if (isErrored) {
    activityText = theme.fg("error", `[${agent.status.replace("_", " ")}]`);
  } else if (agent.status === "queued") {
    activityText = theme.fg("dim", "[queued]");
  } else {
    activityText = theme.fg("dim", "—");
  }

  const elapsed = agentElapsed(agent, clock());
  const time = elapsed !== undefined ? formatDuration(elapsed) : "—";
  const calls = `t${agent.turns ?? 0}`;
  const toolCallStr = String(agent.toolCalls ?? 0);
  const { tokens } = agentUsageCells(agent);

  // Completed rows are muted cell by cell: one colour around the whole row
  // would be cancelled by the first inner reset (goal 41 A3).
  const muted = (t: string) => (agent.status === "completed" ? theme.fg("muted", t) : t);

  const glyphW = 2;
  // Name column: up to 20 visible chars (depth eats into this via indent)
  const nameW = Math.min(20, Math.max(4, vw(rawName)));
  const callsW = 4;   // "t0".."t99"
  const toolW  = 4;   // calls
  const tokensW = 6;
  const timeW  = 6;
  const gap = 1;
  /** Turns/calls are not worth truncating the activity to a stub (goal 41
   *  follow-up). Below this much room they are dropped first, like the
   *  dashboard drops them under 90 columns. 14 leaves two short words plus an
   *  ellipsis on a 40-column terminal. */
  const MIN_ACTIVITY_W = 14;

  const tryCols = (
    keepTime: boolean,
    keepTokens: boolean,
    keepCalls: boolean,
    keepToolCalls: boolean,
    minActivity = MIN_ACTIVITY_W,
  ): string | null => {
    const cells: Array<{ text: string; width: number; align?: "left" | "right" }> = [
      { text: glyph, width: glyphW },
      { text: muted(rawName), width: nameW },
      { text: activityText, width: 1 }, // flex — fills remaining space
    ];
    if (keepToolCalls) cells.push({ text: muted(toolCallStr), width: toolW, align: "right" });
    if (keepCalls) cells.push({ text: muted(calls), width: callsW, align: "right" });
    if (keepTokens) cells.push({ text: muted(tokens), width: tokensW, align: "right" });
    if (keepTime) cells.push({ text: muted(time), width: timeW, align: "right" });
    const fixedWidth =
      cells.reduce((s, c) => s + c.width, 0) + gap * Math.max(0, cells.length - 1);
    // The row is prefixed with "<gutter> " (2 cols), so budget = width - 2.
    // `fixedWidth` already counts the activity placeholder (1 col); replacing it
    // must not lose that column, or every row ends one cell early.
    const activityW = width - 1 - fixedWidth;
    if (activityW < minActivity) return null;
    cells[2].width = activityW;
    return cols(cells, gap);
  };

  const row =
    // Drop low-value columns first; elapsed time is kept the longest. Rows that
    // still carry turns/calls need enough room for readable activity, otherwise
    // those two columns go instead (goal 41 follow-up).
    tryCols(true,  true,  true,  true)  ??
    tryCols(true,  false, true,  true)  ??
    tryCols(true,  false, false, true)  ??
    tryCols(true,  false, false, false, 4) ??
    tryCols(false, false, false, false) ??
    cols([{ text: glyph, width: glyphW }, { text: muted(rawName), width: nameW }], gap);

  const content = fit(row, width - 2);
  return `${gutter} ${content}`;
}

/** Strip control characters and collapse whitespace for safe terminal display. */
export function safeText(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = typeof value === "string" ? value : safeJson(value);
  return oneLine(s);
}

/** Render an object as compact JSON, falling back to String(value). */
export function safeJson(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Single-line: strip control chars, collapse whitespace, trim. */
export function oneLine(value: string | undefined): string {
  return (value ?? "").replace(/[\u0000-\u001F]/g, " ").replace(/\s+/g, " ").trim();
}

/** Width alias so UI code reads `vw(text)` instead of `visibleWidth(text)`. */
export const vw = visibleWidth;

/** Truncate to fit within `width` visible columns, never splitting ANSI. */
export function fit(text: string, width: number, ellipsis = "…"): string {
  if (visibleWidth(text) <= width) return text;
  const keep = Math.max(0, width - visibleWidth(ellipsis));
  return sliceByColumn(text, 0, keep, true) + ellipsis;
}

/** Pad `text` on the right to `width` visible columns. */
export function padEnd(text: string, width: number): string {
  const pad = Math.max(0, width - vw(text));
  return text + " ".repeat(pad);
}

/** Pad `text` on the left to `width` visible columns. */
export function padStart(text: string, width: number): string {
  const pad = Math.max(0, width - vw(text));
  return " ".repeat(pad) + text;
}

/** Truncate to fit within `width` visible columns, never splitting ANSI. */
export function truncate(text: string, width: number): string {
  return fit(text, width);
}

/**
 * Render a fixed column grid. Each cell is truncated/padded to its column
 * width; metric columns are right-aligned. `gap` is the space between cells.
 */
export function cols(
  cells: Array<{ text: string; width: number; align?: "left" | "right" }>,
  gap = 1,
): string {
  const sep = " ".repeat(gap);
  return cells
    .map((cell) => {
      const content = fit(cell.text, cell.width);
      return cell.align === "right" ? padStart(content, cell.width) : padEnd(content, cell.width);
    })
    .join(sep);
}

/**
 * A two-segment status line, e.g. "branch ◂ tokens · phase · cost".
 * Keeps output stable across widths.
 */
export function statusLine(parts: Array<string | undefined>): string {
  return parts.filter((p) => p && p.length > 0).join(" · ");
}

// ── theme-colored helpers (only used by TUI components) ─────────────────

/** Status glyph for an activity/run status (uncolored, for plain-text surfaces). */
/** Status as plain words, e.g. "timed_out" → "timed out" (goal 41 C6). */
export function statusWord(status: UiStatus): string {
  return status.replace(/_/g, " ");
}

export function statusGlyph(status: UiStatus): string {
  return STATUS_STYLE[status].glyph;
}

const AGENT_STATUS_ORDER: UiStatus[] = [
  "running", "queued", "completed", "failed", "timed_out", "stopped", "unavailable",
];

/** Per-status agent counts, non-zero only, in a stable order. Every status
 *  is counted exactly once, so the counts always sum to `agents.length`. */
export function agentStatusCounts(
  agents: ReadonlyArray<{ status: string }>,
): Array<{ status: UiStatus; count: number }> {
  const counts = new Map<UiStatus, number>();
  for (const a of agents) counts.set(a.status as UiStatus, (counts.get(a.status as UiStatus) ?? 0) + 1);
  const ordered = [
    ...AGENT_STATUS_ORDER.filter((s) => counts.has(s)),
    ...[...counts.keys()].filter((s) => !AGENT_STATUS_ORDER.includes(s)),
  ];
  return ordered.map((status) => ({ status, count: counts.get(status)! }));
}

/** One host call as an aligned row: glyph · label · error/preview · time.
 *  `width` is the full row width including the 2-col indent. */
export function callRow(
  theme: Theme,
  call: {
    ref: string; label?: string; status: UiStatus; error?: string; preview?: string;
    startedAt: number; finishedAt?: number;
  },
  width: number,
  now: number,
  frame: number,
): string {
  const glyph = renderStatus(theme, call.status, frame, true);
  const label = call.label || call.ref;
  const detail = call.error
    ? theme.fg("error", oneLine(call.error))
    : call.preview
      ? theme.fg("dim", oneLine(call.preview))
      : "";
  const elapsed = (call.finishedAt ?? now) - call.startedAt;
  const time = formatDuration(Math.max(0, elapsed));
  const budget = Math.max(0, width - 2);
  const timeW = 6; // "59m59s"
  const labelW = Math.min(Math.max(8, vw(label)), Math.max(8, Math.floor(budget * 0.4)));
  const detailW = Math.max(0, budget - 2 - labelW - timeW - 3);
  const cells: Array<{ text: string; width: number; align?: "left" | "right" }> = [
    { text: glyph, width: 2 },
    { text: label, width: labelW },
    { text: detail, width: detailW },
    { text: time, width: timeW, align: "right" },
  ];
  return fit(`  ${cols(cells, 1)}`, width);
}

/** Calls worth listing for a run: all of them when the run has no agent
 *  records (otherwise `agents.*` calls would vanish), else only non-agent
 *  calls, since agents already have their own table. */
export function visibleCalls<C extends { kind: string }>(calls: C[], hasAgents: boolean): C[] {
  return hasAgents ? calls.filter((c) => c.kind !== "agent") : calls;
}

/** Colored status glyph using a pi-coding-agent Theme (static, no animation). */
export function colorStatus(theme: Theme, status: UiStatus): string {
  const style = STATUS_STYLE[status];
  return theme.fg(style.token, style.glyph);
}

/** Single source of truth for the status line / widget title text.
 * Pure in the snapshot + clock — no theme, no side effects. Every surface
 * (status bar, footer run segment, widget title) renders from this summary.
 */
export interface StatusSummary {
  /** Whether a run/agent is currently active. */
  active: boolean;
  /** Uncolored status glyph. */
  glyph: string;
  /** Run name, or "forgery" when idle/recent. */
  label: string;
  /** Call count, if any. */
  calls: number | undefined;
  /** Agents belonging to the run, if any. */
  agents?: number;
  /** Token count, if any. */
  tokens: number | undefined;
  /** Cost, if any. */
  cost: number | undefined;
  /** Elapsed ms for an active run, or frozen wall time for a finished run. */
  elapsed: number | undefined;
  /** Subgoal completed/total, if any subgoals exist. */
  subgoal?: { completed: number; total: number };
  /** Raw status string of the active/recent run. */
  status: string;
  /** Set when the run was aborted (Esc, timeout, budget) rather than failing. */
  stop?: RunStopState;
}

/** Error strings that mean a run was stopped on purpose, not that it failed. */
const STOP_REASONS = new Set(["aborted", "timeout", "budget exceeded", "cancelled"]);

/** How an aborted run is winding down, derived from real store state. */
export interface RunStopState {
  /** Why it stopped: "aborted" | "timeout" | "budget exceeded" | "cancelled". */
  reason: string;
  /** Agents of the run whose process has not exited yet. */
  exiting: number;
  /** Agents of the run whose process was stopped (never-started ones excluded). */
  killed: number;
}

/**
 * Retention policy shared by the widget and the footer's run segment: recent
 * activity stays surfaced for `retainMs` after the run finishes, then hides.
 * Visible while a run or agent is running; a finished run stays for the
 * window (so "why did it stop" remains readable) and then disappears.
 */
export function recentActivityVisible(
  snap: Pick<ForgerySnapshot, "runs" | "agents">,
  retainMs: number,
  now: number = Date.now(),
): boolean {
  const active = snap.runs.find((r) => r.status === "running");
  if (active) return true;
  const finished = snap.runs[0];
  if (finished && finished.finishedAt && now - finished.finishedAt < retainMs) return true;
  return snap.agents.some((a) => a.status === "running");
}

/** Stop state for a finished run, or undefined when it was not aborted. */
export function runStopState(
  run: { id: string; status: string; error?: string },
  agents: ReadonlyArray<{ runId?: string; status: string; exiting?: boolean; neverStarted?: boolean }>,
): RunStopState | undefined {
  if (run.status === "running" || run.status === "completed") return undefined;
  if (!run.error || !STOP_REASONS.has(run.error)) return undefined;
  const own = agents.filter((a) => a.runId === run.id);
  return {
    reason: run.error,
    exiting: own.filter((a) => a.status === "running" || a.exiting).length,
    killed: own.filter((a) => a.status === "stopped" && !a.neverStarted).length,
  };
}

/** "stopping… (1 agent exiting)" or "stopped: timeout · 2 agents killed". */
export function formatStopState(stop: RunStopState): string {
  const n = (k: number) => `${k} ${k === 1 ? "agent" : "agents"}`;
  if (stop.exiting > 0) return `stopping… (${n(stop.exiting)} exiting)`;
  return `stopped: ${stop.reason}${stop.killed > 0 ? ` · ${n(stop.killed)} killed` : ""}`;
}

/** Tokens and cost of one run: the single source for footer, widget and
 *  dashboard (goal 41 B2). Run metrics win, then call metrics, then agent
 *  usage, so nothing is counted twice. Zero is reported as undefined. */
export function runUsage(
  run: ForgerySnapshot["runs"][number],
  agents: ReadonlyArray<ForgeryAgentRecord>,
): { tokens?: number; cost?: number } {
  const own = agents.filter((a) => a.runId === run.id);
  const sum = <T>(xs: readonly T[], f: (x: T) => number | undefined) => xs.reduce((n, x) => n + (f(x) ?? 0), 0);
  return {
    tokens:
      run.metrics?.tokens ||
      sum(run.calls, (c) => c.metrics?.tokens) ||
      sum(own, (a) => (a.usage?.input ?? 0) + (a.usage?.output ?? 0)) ||
      undefined,
    cost:
      run.metrics?.cost || sum(run.calls, (c) => c.metrics?.cost) || sum(own, (a) => a.usage?.cost) || undefined,
  };
}

/** Build a status summary purely from the activity snapshot and clock. */
export function summarizeStatus(
  snap: ForgerySnapshot,
  clock: () => number,
): StatusSummary {
  const active = snap.runs.find((r) => r.status === "running");
  const target = active ?? snap.runs[0];
  if (target) {
    const runAgents = snap.agents.filter((a) => a.runId === target.id);
    const usage = runUsage(target, snap.agents);
    const stop = active ? undefined : runStopState(target, snap.agents);
    return {
      active: active !== undefined,
      glyph: statusGlyph(stop ? "stopped" : target.status),
      stop,
      label: target.name,
      calls: target.calls.length,
      agents: runAgents.length,
      tokens: usage.tokens,
      cost: usage.cost,
      elapsed: active
        ? target.startedAt !== undefined ? clock() - target.startedAt : undefined
        : target.finishedAt !== undefined ? target.finishedAt - target.startedAt : undefined,
      subgoal: target.subgoals.length > 0
        ? {
            completed: target.subgoals.filter((s) => s.status === "completed").length,
            total: target.subgoals.length,
          }
        : undefined,
      status: target.status,
    };
  }
  return {
    active: false,
    glyph: "",
    label: "forgery",
    calls: undefined,
    tokens: undefined,
    cost: undefined,
    elapsed: undefined,
    status: "",
  };
}

/** Shared run telemetry for the compact status string and custom footer. */
export function formatStatusMetrics(summary: StatusSummary): string {
  return statusLine([
    summary.calls
      ? `${summary.calls} ${summary.calls === 1 ? "call" : "calls"}`
      : undefined,
    summary.agents
      ? `${summary.agents} ${summary.agents === 1 ? "agent" : "agents"}`
      : undefined,
    summary.tokens ? `${formatTokens(summary.tokens)} tok` : undefined,
    summary.cost !== undefined && summary.cost !== 0 ? formatCost(summary.cost) : undefined,
    summary.elapsed !== undefined ? formatDuration(summary.elapsed) : undefined,
    summary.subgoal
      ? `subgoals ${summary.subgoal.completed}/${summary.subgoal.total}`
      : undefined,
  ]);
}

/** Compact status string from a summary.
 *  e.g. "⠹ forgery · 2 calls · 1m12s" or "✓ forgery completed · $0.42". */
export function formatStatusSummary(summary: StatusSummary): string {
  const metrics = formatStatusMetrics(summary);
  if (!summary.active) {
    if (!summary.status) return "forgery · idle";
    if (summary.stop) {
      return statusLine([`${summary.glyph} ${summary.label} ${formatStopState(summary.stop)}`, metrics]);
    }
    return statusLine([`${summary.glyph} ${summary.label} ${summary.status}`, metrics]);
  }
  return statusLine([`${summary.glyph} ${summary.label}`, metrics]);
}

/** Colored, truncated, single-line label. */
export function colorSafe(theme: Theme, text: string): string {
  return theme.fg("text", safeText(text));
}

// ── box drawing (for beautiful terminal output) ──────────────────────────

const BOX = {
  tl: "┌",
  tr: "┐",
  bl: "└",
  br: "┘",
  h: "─",
  v: "│",
};

/** Wrap lines in a width-aware box-drawing border. Returns the boxed lines. */
export function box(lines: string[], title?: string): string[] {
  if (lines.length === 0) return [];
  const pad = title ? 2 : 0;
  const contentWidth = Math.max(...lines.map((l) => vw(l)));
  const width = contentWidth + pad + 4; // 2 for borders + 2 for inner padding

  let top: string;
  if (title) {
    const titleLen = vw(title);
    const innerWidth = width - 2; // space between corners
    const available = innerWidth - titleLen - 2; // 2 for spaces around title
    const left = Math.max(0, Math.floor(available / 2));
    const right = Math.max(0, available - left);
    top = `${BOX.tl}${BOX.h.repeat(left)} ${title} ${BOX.h.repeat(right)}${BOX.tr}`;
  } else {
    top = BOX.tl + BOX.h.repeat(width - 2) + BOX.tr;
  }
  const body = lines.map((l) => BOX.v + " " + padEnd(l, width - 4) + " " + BOX.v);
  const bottom = BOX.bl + BOX.h.repeat(width - 2) + BOX.br;
  return [top, ...body, bottom];
}

const PANEL = {
  tl: "╭",
  tr: "╮",
  bl: "╰",
  br: "╯",
  h: "─",
  v: "│",
};

/** Wrap lines in a rounded panel with optional top title and bottom hint.
 *  With `width`, the panel is exactly `width` columns wide: content, title
 *  and hint are truncated to fit and both side borders are always drawn.
 *  Without it, the panel sizes itself to its content. */
export function panel(
  lines: string[],
  opts: { title?: string; bottom?: string; width?: number } = {},
): string[] {
  const hasContent = lines.length > 0 || !!opts.title || !!opts.bottom;
  if (!hasContent) return [];
  const natural = Math.max(
    0,
    ...lines.map((l) => vw(l)),
    opts.title ? vw(opts.title) + 2 : 0,
    opts.bottom ? vw(opts.bottom) + 2 : 0,
  ) + 4; // 2 borders + 2 padding
  const width = opts.width !== undefined ? Math.max(4, opts.width) : natural;
  const inner = width - 4;

  const top = opts.title
    ? borderedTitle(PANEL.tl, PANEL.tr, fit(opts.title, Math.max(0, inner - 2)), width)
    : PANEL.tl + PANEL.h.repeat(width - 2) + PANEL.tr;
  // Host text may contain line breaks or tabs, which would break the frame.
  const body = lines.map((l) => l.replace(/[\r\n\t]+/g, " ")).map((l) => PANEL.v + " " + padEnd(fit(l, inner), inner) + " " + PANEL.v);
  const btm = opts.bottom
    ? borderedTitle(PANEL.bl, PANEL.br, fit(opts.bottom, Math.max(0, inner - 2)), width)
    : PANEL.bl + PANEL.h.repeat(width - 2) + PANEL.br;
  return [top, ...body, btm];
}

/** A border line `left ── title ── right` exactly `width` columns wide. */
function borderedTitle(left: string, right: string, title: string, width: number): string {
  const available = Math.max(0, width - 2 - vw(title) - 2); // corners + spaces around title
  const l = Math.floor(available / 2);
  return `${left}${PANEL.h.repeat(l)} ${title} ${PANEL.h.repeat(available - l)}${right}`;
}

/** Format a single call's summary line for display. */
export function formatCallSummary(
  ref: string,
  status: UiStatus,
  durationMs: number | undefined,
  metrics?: { tokens?: number; cost?: number },
): string {
  const glyph = statusGlyph(status);
  const dur = durationMs !== undefined ? ` ${formatDuration(durationMs)}` : "";
  const tok = metrics?.tokens !== undefined ? ` ${formatTokens(metrics.tokens)} tok` : "";
  const cst = metrics?.cost !== undefined && metrics.cost > 0 ? ` ${formatCost(metrics.cost)}` : "";
  return `${glyph} ${ref}${dur}${tok}${cst}`;
}
