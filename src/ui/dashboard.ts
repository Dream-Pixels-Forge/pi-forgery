/**
 * pi-forgery — /forgery dashboard modal.
 *
 * A full-screen overlay with two views:
 *   - Activity: phase panels + entity list, status filter, step between runs
 *   - Settings: the live host call registry + agent runner config
 *
 * Opened via `ctx.ui.custom(overlay, {overlay: true, overlayOptions})`. The
 * component is `Focusable` so it owns the keyboard while open; Esc closes.
 */

import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import type { AgentRunner } from "../agents/runner.js";
import type {
  Component,
  Focusable,
  KeybindingsManager,
  KeyId,
  TUI,
} from "@earendil-works/pi-tui";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { bindingsFor, findBinding, formatKeys, hintFor, VIEW_TITLES, type KeymapView } from "./keymap";
import type {
  ForgeryAgentRecord,
  ForgeryEvent,
  ForgeryRun,
  ForgerySnapshot,
  ForgerySubgoal,
} from "../activity/types";
import {
  colorSafe,
  colorStatus,
  fit,
  formatCost,
  formatToolBreadcrumbs,
  formatDuration,
  formatTimelineBar,
  formatTokens,
  oneLine,
  safeText,
  safeJson,
  statusGlyph,
  truncate,
  panel,
  cols,
  agentElapsed,
  renderStatus,
  vw,
  progressBar,
  agentStatusCounts,
  agentUsageCells,
  callRow,
  runUsage,
  visibleCalls,
  statusWord,
  padEnd,
} from "./format";

/** Agents that did not get to finish their work, including ones that never spawned. */
const isFailure = (a: ForgeryAgentRecord): boolean =>
  a.status === "failed" || a.status === "timed_out" || a.status === "unavailable";

type DashboardView = "activity" | "settings";

export interface ForgeryDashboardOptions {
  /** The live snapshot getter owned by the controller. */
  snapshot: () => ForgerySnapshot;
  /** Close the overlay. */
  done: () => void;
  /** Host calls exposed to forgery programs (settings view). */
  hostCalls: string[];
  /** Agent runner config (settings view). */
  agentConfig: { maxConcurrent: number; piBinary: string };
  /** Agent runner, for lifecycle operations (stop/retry). */
  runner: AgentRunner;
  /** Available terminal rows (used for height-aware layout). */
  rows?: number;
}

export class ForgeryDashboard implements Component, Focusable {
  focused = true;

  private tui: TUI;
  private theme: Theme;
  private keybindings: KeybindingsManager;
  private view: DashboardView = "activity";
  /** Status filter: all / active / completed / failed */
  private filter: "all" | "active" | "completed" | "failed" = "all";
  /** Which run index (most-recent = 0) is focused. */
  private runIndex = 0;
  /** Which entity row is focused within the activity view. */
  private entityIndex = 0;
  /** Scroll offset within the focused pane's entity list. */
  private scrollOffset = 0;
  /** Whether the help overlay is open. */
  private helpOpen = false;
  /** Whether the agent inspection drawer / drill-down is open. */
  private inspectingAgentId?: string;
  /** Scroll offset within the inspecting agent drawer. */
  private inspectScrollOffset = 0;
  /** Available terminal rows (for height-aware layout). */
  private rows = 24;
  /** Event timeline filter: all / errors / agents / phases. */
  private eventFilter: "all" | "errors" | "agents" | "phases" = "all";
  /** Show relative time (+42s) instead of clock time in events. */
  private relativeTime = false;
  /** Scroll offset within the events timeline. */
  private eventScrollOffset = 0;
  /** Whether the user is typing a live filter string (`/` entered filter mode). */
  private filtering = false;
  /** Live filter text — agents whose name/task/status contain it (case-insensitive). */
  private filterText = "";
  /** SG-28: show the agents pane as a waterfall timeline. */
  private timelineMode = false;
  private opts: ForgeryDashboardOptions;

  /** Handlers for the activity-view actions declared in `KEYMAP` (keymap.ts). */
  private static readonly ACTIVITY_ACTIONS: Record<string, (d: ForgeryDashboard) => void> = {
    cycleFilter: (d) => d.cycleFilter(),
    prevRun: (d) => d.prevRun(),
    nextRun: (d) => d.nextRun(),
    selectUp: (d) => d.move(-1),
    selectDown: (d) => d.move(1),
    details: (d) => d.toggleDetails(),
    stopAgent: (d) => d.stopFocusedAgent(),
    retryAgent: (d) => void d.retryFocusedAgent(),
    startFilter: (d) => d.startFiltering(),
    help: (d) => (d.helpOpen = !d.helpOpen),
    close: (d) => d.closeOrBack(),
    viewActivity: (d) => (d.view = "activity"),
    viewSettings: (d) => (d.view = "settings"),
    pageUp: (d) => d.scrollPage(-1),
    pageDown: (d) => d.scrollPage(1),
    top: (d) => d.scrollTop(),
    bottom: (d) => d.scrollBottom(),
    relativeTime: (d) => d.toggleRelativeTime(),
    eventFilter: (d) => d.cycleEventFilter(),
    timeline: (d) => (d.timelineMode = !d.timelineMode),
  };

  /** Handlers for the inspector-drawer actions. */
  private static readonly INSPECTOR_ACTIONS: Record<string, (d: ForgeryDashboard) => void> = {
    scrollUp: (d) => (d.inspectScrollOffset = Math.max(0, d.inspectScrollOffset - 1)),
    scrollDown: (d) => (d.inspectScrollOffset += 1),
    pageUp: (d) => (d.inspectScrollOffset = Math.max(0, d.inspectScrollOffset - 6)),
    pageDown: (d) => (d.inspectScrollOffset += 6),
    top: (d) => (d.inspectScrollOffset = 0),
    close: (d) => {
      d.inspectingAgentId = undefined;
      d.inspectScrollOffset = 0;
    },
  };

  /** Handlers for the text-filter mode actions. */
  private static readonly FILTER_ACTIONS: Record<string, (d: ForgeryDashboard) => void> = {
    apply: (d) => (d.filtering = false),
    cancel: (d) => {
      d.filtering = false;
      d.filterText = "";
    },
    erase: (d) => (d.filterText = d.filterText.slice(0, -1)),
  };

  /** Run the binding for `data` in `view`; throws if the keymap names an
   *  action this component does not implement (caught by tests). */
  #dispatch(
    view: KeymapView,
    actions: Record<string, (d: ForgeryDashboard) => void>,
    data: string,
  ): boolean {
    const binding = findBinding(view, data);
    if (!binding) return false;
    const run = actions[binding.action];
    if (!run) throw new Error(`keymap action "${binding.action}" has no handler in view ${view}`);
    run(this);
    return true;
  }

  constructor(
    tui: TUI,
    theme: Theme,
    keybindings: KeybindingsManager,
    opts: ForgeryDashboardOptions,
  ) {
    this.tui = tui;
    this.theme = theme;
    this.keybindings = keybindings;
    this.opts = opts;
    this.rows = opts.rows ?? 24;
  }

  invalidate(): void {
    /* nothing to do — render is re-called by TUI on requestRender */
  }

  handleInput(data: string): void {
    if (this.helpOpen) {
      // Any key closes the help overlay.
      this.helpOpen = false;
      this.tui.requestRender();
      return;
    }
    if (this.inspectingAgentId) {
      // The inspector is modal: keys it does not bind are ignored, so e.g.
      // `s` cannot silently stop an agent in the view behind it.
      if (this.#dispatch("inspector", ForgeryDashboard.INSPECTOR_ACTIONS, data)) {
        this.tui.requestRender();
      }
      return;
    }
    // ── live agent text filter (SG-29) ─────────────────────────────
    if (this.filtering) {
      if (!this.#dispatch("filter", ForgeryDashboard.FILTER_ACTIONS, data)) {
        // Printable characters extend the filter; anything else is ignored.
        if (data.length === 1 && data >= " " && data <= "~") this.filterText += data;
      }
      this.tui.requestRender();
      return;
    }
    this.#dispatch("activity", ForgeryDashboard.ACTIVITY_ACTIONS, data);
    this.tui.requestRender();
  }

  /** Move to the previous run, resetting the entity selection. */
  prevRun(): void {
    const runs = this.opts.snapshot().runs;
    if (runs.length === 0) return;
    this.runIndex = Math.max(0, this.runIndex - 1);
    this.entityIndex = 0;
  }

  /** Move to the next run, resetting the entity selection. */
  nextRun(): void {
    const runs = this.opts.snapshot().runs;
    if (runs.length === 0) return;
    this.runIndex = Math.min(runs.length - 1, this.runIndex + 1);
    this.entityIndex = 0;
  }

  /** Move the entity selection up/down, clamped to the filtered list. */
  move(delta: number): void {
    const entities = this.#filteredAgents(this.#focusedRunAgents(), this.filter, this.filterText);
    this.entityIndex = Math.max(0, Math.min(entities.length - 1, this.entityIndex + delta));
  }

  /** Cycle the status filter, resetting the entity selection and clearing text filter. */
  cycleFilter(): void {
    const order: Array<"all" | "active" | "completed" | "failed"> = [
      "all",
      "active",
      "completed",
      "failed",
    ];
    const i = order.indexOf(this.filter);
    this.filter = order[(i + 1) % order.length];
    this.filterText = "";
    this.filtering = false;
    this.entityIndex = 0;
  }

  /** Start live text-filter mode (SG-29: `/` key). Clears any current text. */
  startFiltering(): void {
    this.filtering = true;
    this.filterText = "";
  }

  /** Agents of the run being shown. */
  #focusedRunAgents(): ForgeryAgentRecord[] {
    const snap = this.opts.snapshot();
    const focus = snap.runs[this.runIndex] ?? snap.runs.find((r) => r.status === "running") ?? snap.runs[0];
    return focus ? snap.agents.filter((a) => a.runId === focus.id) : snap.agents;
  }

  /** The agent at the focused row: same run, filter and tree order as the
   *  table, so stop/retry act on the row the user sees highlighted. */
  #focusedAgent(): ForgeryAgentRecord | undefined {
    const filtered = this.#filteredAgents(this.#focusedRunAgents(), this.filter, this.filterText);
    return this.#buildAgentTree(filtered)[this.entityIndex]?.agent;
  }

  /** Stop the currently focused agent (SG-29: `s` key). */
  stopFocusedAgent(): void {
    const agent = this.#focusedAgent();
    if (!agent) return;
    this.opts.runner.stop(agent.id);
  }

  /** Retry the currently focused agent (SG-29: `r` key). Only failed/stopped/
   *  timed_out/unavailable agents can be retried. */
  async retryFocusedAgent(): Promise<void> {
    const agent = this.#focusedAgent();
    if (!agent) return;
    await this.opts.runner.retry(agent.id);
  }

  /** Toggle details/inspection drawer for the focused agent entity. */
  toggleDetails(): void {
    if (this.inspectingAgentId) {
      this.inspectingAgentId = undefined;
      this.inspectScrollOffset = 0;
      return;
    }
    const target = this.#focusedAgent();
    if (target) {
      this.inspectingAgentId = target.id;
      this.inspectScrollOffset = 0;
    }
  }

  /** Cycle the event timeline filter: all → errors → agents → phases. */
  cycleEventFilter(): void {
    const order: Array<"all" | "errors" | "agents" | "phases"> = [
      "all",
      "errors",
      "agents",
      "phases",
    ];
    const i = order.indexOf(this.eventFilter);
    this.eventFilter = order[(i + 1) % order.length];
  }

  /** Toggle between absolute and relative time in the events timeline. */
  toggleRelativeTime(): void {
    this.relativeTime = !this.relativeTime;
  }

  /** Go back one settings level, or close the overlay at the root. */
  closeOrBack(): void {
    if (this.inspectingAgentId) {
      this.inspectingAgentId = undefined;
      this.inspectScrollOffset = 0;
    } else if (this.view === "settings") {
      this.view = "activity";
    } else {
      this.opts.done();
    }
  }

  render(width: number): string[] {
    if (this.helpOpen) return this.#renderHelp(width);
    if (this.inspectingAgentId) {
      return this.#renderInspector(width);
    }
    if (this.view === "settings") {
      return this.#renderSettings(width);
    }
    return this.#renderActivity(width);
  }

  /** Render the help overlay — generated from KEYMAP, grouped by view. */
  #renderHelp(width: number): string[] {
    const theme = this.theme;
    const lines: string[] = [
      theme.fg("text", theme.bold("⌨ /forgery — keybindings")),
      theme.fg("dim", "press any key to close"),
    ];
    const views: KeymapView[] = ["activity", "inspector", "filter", "widget"];
    const keyW = Math.max(...views.flatMap((v) => bindingsFor(v).map((b) => visibleWidth(formatKeys(b.keys)))));
    for (const view of views) {
      lines.push("", theme.fg("accent", theme.bold(VIEW_TITLES[view])));
      for (const b of bindingsFor(view)) {
        lines.push(`  ${theme.fg("muted", padEnd(formatKeys(b.keys), keyW))}  ${b.label}`);
      }
    }
    lines.push("", theme.fg("dim", "in the text filter, type to narrow the agent list"));
    return panel(lines, { title: "keybindings", width });
  }

  #renderActivity(width: number): string[] {
    const snap = this.opts.snapshot();
    const theme = this.theme;
    const runs = snap.runs;
    const active = runs.find((r) => r.status === "running");
    this.runIndex = Math.max(0, Math.min(runs.length - 1, this.runIndex));
    const focus = runs[this.runIndex] ?? active ?? runs[0];

    const lines: string[] = [];

    // Tab bar only when there is more than one run to switch between;
    // with one run the summary below already names it (goal 41 A6).
    const tabBar = this.#renderTabBar(width - 4, runs, this.runIndex, theme, snap);
    if (tabBar.length > 0) lines.push(...tabBar, "");

    if (!focus) {
      lines.push(theme.fg("text", "No runs yet — forgery_exec activity appears here."));
      lines.push(theme.fg("dim", "Ask the agent to use forgery_exec; ? shows keys."));
      lines.push(theme.fg("dim", `host calls: ${this.opts.hostCalls.length} · agents: ${snap.agents.length}`));
      return panel(lines, { title: "⌗ /forgery", width });
    }

    // Summary block: goal, progress bar, agent counts, tokens, cost.
    lines.push(...this.#renderSummary(width, focus, snap, theme));
    lines.push("");

    // Body: agents then subgoals, stacked.
    const frame = Math.floor(snap.now / 80) % 10;
    const runAgents = snap.agents.filter((a) => a.runId === focus.id);
    const agents = this.#filteredAgents(runAgents, this.filter, this.filterText);
    // Clamp entity selection to the filtered list.
    this.entityIndex = Math.max(0, Math.min(agents.length - 1, this.entityIndex));
    const subgoals = focus.subgoals ?? [];

    const agentLines = this.timelineMode
      ? this.#renderTimeline(width, focus, agents, snap, theme)
      : this.#renderAgentLines(agents, theme, frame, this.entityIndex, snap, width);
    const subgoalLines = this.#renderSubgoalLines(subgoals, theme, frame);
    const callLines = visibleCalls(focus.calls ?? [], runAgents.length > 0).map((c) =>
      callRow(theme, c, width - 4, snap.now, frame),
    );

    // Height-aware layout: compute rows available for panes after header/summary.
    const headerLines = tabBar.length > 0 ? tabBar.length + 1 : 0;
    const summaryLines = this.#renderSummary(width, focus, snap, theme).length + 1;
    const hintLines = 1;
    const paneRows = Math.max(3, this.rows - headerLines - summaryLines - hintLines - 2);

    const agentScroll = this.#scrollPane(agentLines, paneRows);
    const subgoalScroll = this.#scrollPane(subgoalLines, paneRows);
    lines.push(...agentScroll);
    if (agentScroll.length > 0 && subgoalScroll.length > 0) lines.push("");
    lines.push(...subgoalScroll);
    if (runAgents.length > 0 && agents.length === 0) {
      if (subgoalScroll.length > 0) lines.push("");
      lines.push(theme.fg("dim", "No agents match the filter (tab changes status, / edits text)."));
    } else if (agentLines.length === 0 && subgoalLines.length === 0 && callLines.length === 0) {
      lines.push(theme.fg("dim", focus.status === "running" ? "Waiting for the first call…" : "Run ended: no calls were made."));
    }
    if (callLines.length > 0) {
      if (runAgents.length > 0 || subgoalScroll.length > 0) lines.push("");
      const callScroll = this.#scrollPane(callLines, paneRows);
      lines.push(...callScroll);
      if (callScroll.length < callLines.length) {
        lines.push(theme.fg("muted", `  ↓ ${callLines.length - callScroll.length} more calls`));
      }
    }
    if (agentScroll.length < agentLines.length) {
      lines.push(theme.fg("muted", `  ↓ ${agentLines.length - agentScroll.length} more`));
    }
    if (subgoalScroll.length < subgoalLines.length) {
      lines.push(theme.fg("muted", `  ↓ ${subgoalLines.length - subgoalScroll.length} more`));
    }

    // Events pane (most recent events).
    const eventLines = this.#renderEvents(width, focus, snap, theme);
    if (eventLines.length > 0) {
      lines.push("");
      lines.push(...eventLines);
    }

    // Items pane (deliverables/artifacts produced by the run).
    const itemLines = this.#renderItems(width, focus, snap, theme);
    if (itemLines.length > 0) {
      lines.push("");
      lines.push(...itemLines);
    }

    const hint = theme.fg("muted", hintFor("activity"));
    return panel(lines, { title: "⌗ /forgery", bottom: hint, width });
  }

  /** SG-28: Gantt-style waterfall of the focused run's agents, in table order
   *  so the selected row matches stop/retry/details. Agents without a
   *  finishedAt extend to `snap.now`. */
  #renderTimeline(
    width: number,
    focus: ForgeryRun,
    agents: ForgeryAgentRecord[],
    snap: ForgerySnapshot,
    theme: Theme,
  ): string[] {
    const lines: string[] = [theme.fg("accent", "timeline")];
    if (agents.length === 0) {
      lines.push(theme.fg("dim", "  no agents to show"));
      return lines;
    }
    const runStart = Math.min(focus.startedAt, ...agents.map((a) => a.startedAt));
    const runEnd = Math.max(focus.finishedAt ?? snap.now, ...agents.map((a) => a.finishedAt ?? snap.now));
    const durW = 6; // "59m59s"
    const MIN_CELLS = 4;
    // Panel inner width minus gutter, two gaps, the bar's brackets and time.
    const room = Math.max(1, width - 4) - 2 - 2 - 2 - durW;
    const showBar = room >= MIN_CELLS * 2;
    // Without the bar, the name takes its brackets and gap as well.
    const nameW = showBar ? Math.min(18, room - MIN_CELLS) : Math.max(4, room + 3);
    const cells = showBar ? room - nameW : 0;
    this.#buildAgentTree(agents).forEach(({ agent }, i) => {
      const color: ThemeColor = isFailure(agent)
        ? "error"
        : agent.status === "running"
          ? "accent"
          : agent.status === "completed"
            ? "success"
            : "muted";
      const ran = agent.status !== "queued" && !agent.neverStarted;
      const bar = !showBar
        ? ""
        : ran
          ? formatTimelineBar(agent.startedAt, agent.finishedAt ?? snap.now, runStart, runEnd, cells)
          : `[${"░".repeat(cells)}]`;
      const gutter = i === this.entityIndex ? theme.fg("accent", "▌") : " ";
      const name = padEnd(fit(agent.name, nameW), nameW);
      const elapsed = agentElapsed(agent, snap.now);
      const time = (elapsed !== undefined ? formatDuration(elapsed) : "—").padStart(durW);
      lines.push(`${gutter} ${name} ${bar ? `${theme.fg(color, bar)} ` : ""}${theme.fg("dim", time)}`);
    });
    return lines;
  }

  /** Tab bar: every run, active highlighted with ‹ › and a status glyph. */
  #renderTabBar(
    width: number,
    runs: ForgeryRun[],
    runIndex: number,
    theme: Theme,
    snap: ForgerySnapshot,
  ): string[] {
    if (runs.length <= 1) return [];
    const shown = runs.slice(0, 6);
    const parts: string[] = [];
    shown.forEach((run, i) => {
      const isActive = i === runIndex;
      const glyph = colorStatus(theme, run.status);
      const name = theme.fg("text", theme.bold(run.name));
      if (isActive) {
        parts.push(`${theme.fg("accent", "‹")} ${glyph} ${name} ${theme.fg("accent", "›")}`);
      } else {
        parts.push(`${glyph} ${theme.fg("dim", run.name)}`);
      }
    });
    const left = parts.join("  ");

    // Active run status on the right.
    const activeRun = runs.find((r) => r.status === "running");
    let right = "";
    if (activeRun) {
      const glyph = renderStatus(theme, "running", Math.floor(snap.now / 80) % 10, true);
      right = `${glyph} ${formatDuration(snap.now - activeRun.startedAt)}`;
    }
    const rightWidth = vw(right);
    const leftWidth = vw(left);
    const gap = Math.max(1, width - leftWidth - rightWidth);
    return [left + " ".repeat(gap) + right];
  }

  /**
   * Summary block: goal label, progress bar, per-status agent chips, tokens, cost, elapsed.
   *
   * Layout:
   *   goal  <name>
   *   ▰▰▰▱▱▱▱▱▱▱ 2/5 subgoals · 3⠹ 1✓ 0✗  ·  1.2k tok · $0.08 · 2m14s
   */
  #renderSummary(
    width: number,
    focus: ForgeryRun,
    snap: ForgerySnapshot,
    theme: Theme,
  ): string[] {
    const lines: string[] = [];
    const subgoals = focus.subgoals ?? [];
    const sgCompleted = subgoals.filter((s) => s.status === "completed").length;
    const sgTotal = subgoals.length;
    const bar = progressBar(sgCompleted, sgTotal > 0 ? sgTotal : undefined, 12);

    const agents = snap.agents.filter((a) => a.runId === focus.id);
    // Same source as the footer and widget (goal 41 B2).
    const { tokens = 0, cost = 0 } = runUsage(focus, snap.agents);

    // Elapsed: running = live clock; finished = frozen at finishedAt
    const elapsed = focus.status === "running"
      ? snap.now - focus.startedAt
      : focus.finishedAt !== undefined
      ? focus.finishedAt - focus.startedAt
      : undefined;

    // ── Line 1: goal label (truncated to width) ──────────────────────
    // One spinner frame per paint, shared with the agent rows (goal 41 A7).
    const frame = Math.floor(snap.now / 80) % 10;
    const statusGl = renderStatus(theme, focus.status, frame, true);
    const goalLabel = `${statusGl} ${theme.fg("text", theme.bold(focus.name ?? "untitled"))}`;
    lines.push(fit(goalLabel, width));

    // ── Line 2: metrics bar ──────────────────────────────────────────
    const parts: string[] = [];
    if (sgTotal > 0) {
      parts.push(`${bar} ${sgCompleted}/${sgTotal} subgoals`);
    }
    // Agent chips — one per status present; always sums to the total.
    const agentChips = agentStatusCounts(agents).map(
      ({ status, count }) => `${count}${renderStatus(theme, status, frame, true)}`,
    );
    const totalAgents = agents.length;
    if (totalAgents > 0) {
      const chipStr = agentChips.length > 0 ? agentChips.join(" ") : String(totalAgents);
      parts.push(`${totalAgents} ${totalAgents === 1 ? "agent" : "agents"} (${chipStr})`);
    }
    const nCalls = focus.calls?.length ?? 0;
    if (nCalls > 0) parts.push(`${nCalls} ${nCalls === 1 ? "call" : "calls"}`);
    if (tokens > 0) parts.push(theme.fg("dim", `${formatTokens(tokens)} tok`));
    if (cost > 0) parts.push(theme.fg("dim", formatCost(cost)));
    if (elapsed !== undefined) parts.push(theme.fg("dim", formatDuration(elapsed)));

    lines.push(fit(parts.join(theme.fg("dim", " · ")), width));
    return lines;
  }

  /**
   * Agent table rows — responsive column grid with:
   *   - proper tree connectors (├─ / └─) per depth level
   *   - error text shown in error colour when status is failed/timed_out/stopped
   *   - turns (t0..tN), tool-calls, tokens, cost, elapsed time
   *   - activity column is flex — fills all available space
   *   - header adapts column widths to match row layout
   */
  #renderAgentLines(
    agents: ForgeryAgentRecord[],
    theme: Theme,
    frame: number,
    entityIndex: number,
    snap: ForgerySnapshot,
    width: number,
  ): string[] {
    const lines: string[] = [];
    if (agents.length === 0) return lines;

    const frameSpinner = Math.floor(snap.now / 80) % 10;

    // Responsive layout (goal 41 A5): below 60 columns only icon, name,
    // activity (status) and time; below 90 no turns/calls; else everything.
    // The name then narrows until activity gets at least ACTIVITY_MIN; when
    // even that does not fit, activity goes so that time stays visible.
    const gap = 1;
    const gutterW = 2; // "▌ " prefix
    const glyphW = 2;
    const timeW = 6; // "59m59s"
    const ACTIVITY_MIN = 12;
    type Opt = "turns" | "calls" | "tokens" | "cost";
    const OPT_W: Record<Opt, number> = { turns: 5, calls: 5, tokens: 6, cost: 7 };
    const optCols: Opt[] =
      width < 60 ? [] : width < 90 ? ["tokens", "cost"] : ["turns", "calls", "tokens", "cost"];
    let nameW = 18;
    const budget = Math.max(1, width - 4) - gutterW; // panel inner minus gutter
    const activityRoom = () => {
      const fixed = glyphW + nameW + timeW + optCols.reduce((n, c) => n + OPT_W[c], 0);
      const nCols = 4 + optCols.length;
      return budget - fixed - gap * (nCols - 1);
    };
    if (activityRoom() < ACTIVITY_MIN) nameW = Math.max(8, nameW - (ACTIVITY_MIN - activityRoom()));
    const showActivity = activityRoom() >= 4;
    const activityW = Math.max(4, activityRoom());
    if (!showActivity) nameW = Math.max(4, budget - glyphW - timeW - gap * 2);

    // Header (icon column intentionally blank).
    const headerCells: Array<{ text: string; width: number; align?: "left" | "right" }> = [
      { text: "",       width: glyphW },
      { text: "name",     width: nameW,   align: "left" },
      ...(showActivity ? [{ text: "activity", width: activityW }] : []),
      ...optCols.map((c) => ({ text: c, width: OPT_W[c], align: "right" as const })),
      { text: "time",     width: timeW,   align: "right" },
    ];
    lines.push(`  ${theme.fg("dim", cols(headerCells, gap))}`);

    const tree = this.#buildAgentTree(agents);

    tree.forEach(({ agent, depth, isLast }, i) => {
      const isFocused = i === entityIndex;
      const gutter = isFocused ? theme.fg("accent", "▌") : " ";

      // Tree connector: depth 0 = no connector; deeper = ├─ or └─ with prefix padding
      const indent = depth > 0 ? `${"  ".repeat(depth - 1)}${isLast ? "└─" : "├─"} ` : "";
      const rawName = `${indent}${agent.name}`;

      const glyph =
        agent.status === "running"
          ? renderStatus(theme, agent.status, frameSpinner, true)
          : colorStatus(theme, agent.status);

      // Name: bold for active agents; muted for completed
      const isErrored =
        isFailure(agent) || agent.status === "stopped";

      const nameText = fit(rawName, nameW);
      const name =
        agent.status === "completed"
          ? theme.fg("muted", nameText)
          : isErrored
          ? theme.fg("error", nameText)
          : theme.fg("text", theme.bold(nameText));

      // Activity: error message when failed, recent tool breadcrumbs, or current step
      let activity: string;
      if (isFailure(agent) && agent.error) {
        // The error itself is shown on its own line under the row (C2).
        activity = theme.fg("error", fit(`[${agent.status.replace("_", " ")}]`, activityW));
      } else if (isErrored && agent.error) {
        activity = theme.fg("error", fit(`✗ ${oneLine(agent.error.split("\n").find((l) => l.trim()) ?? agent.error)}`, activityW));
      } else if (agent.recentCalls && agent.recentCalls.length > 0) {
        activity = formatToolBreadcrumbs(theme, agent.recentCalls, activityW);
      } else if (agent.current) {
        activity = theme.fg("dim", fit(oneLine(agent.current), activityW));
      } else if (agent.status === "queued") {
        activity = theme.fg("dim", fit("[queued]", activityW));
      } else {
        activity = theme.fg("dim", fit("—", activityW));
      }

      const turns  = `t${agent.turns ?? 0}`;
      const calls  = String(agent.toolCalls ?? 0);
      const { tokens, cost } = agentUsageCells(agent);
      const elapsed = agentElapsed(agent, snap.now);
      const time   = elapsed !== undefined ? formatDuration(elapsed) : "—";

      // Completed rows are muted cell by cell: wrapping the whole row would be
      // cancelled by the first inner reset (dead colour codes, goal 41 A3).
      const muted = (t: string) => (agent.status === "completed" ? theme.fg("muted", t) : t);
      const optText: Record<Opt, string> = {
        turns: muted(turns), calls: muted(calls), tokens: muted(tokens), cost: muted(cost),
      };
      const cells: Array<{ text: string; width: number; align?: "left" | "right" }> = [
        { text: glyph,    width: glyphW },
        { text: name,     width: nameW },
        ...(showActivity ? [{ text: activity, width: activityW }] : []),
        ...optCols.map((c) => ({ text: optText[c], width: OPT_W[c], align: "right" as const })),
        { text: muted(time), width: timeW, align: "right" },
      ];

      const row = cols(cells, gap);
      lines.push(`${gutter} ${row}`);
      // Failure first (goal 41 C2): first error line under the row; the full
      // text stays in the details drawer.
      if (isFailure(agent) && agent.error) {
        const first = agent.error.split("\n").find((l) => l.trim()) ?? agent.error;
        lines.push(fit(`      ${theme.fg("error", `↳ ${oneLine(first)}`)}`, Math.max(20, width - 4)));
      }
    });
    return lines;
  }

  /** Subgoal rows (reuses the widget subgoal styling, SG-05). */
  #renderSubgoalLines(
    subgoals: ForgerySubgoal[],
    theme: Theme,
    frame: number,
  ): string[] {
    const lines: string[] = [];
    const byId = new Map(subgoals.map((s) => [s.id, s]));
    const children = new Map<string, ForgerySubgoal[]>();
    const roots: ForgerySubgoal[] = [];
    for (const s of subgoals) {
      if (s.parentSubgoalId && byId.has(s.parentSubgoalId)) {
        const kids = children.get(s.parentSubgoalId) ?? [];
        kids.push(s);
        children.set(s.parentSubgoalId, kids);
      } else {
        roots.push(s);
      }
    }
    let shownCount = 0;
    const visited = new Set<string>();
    const visit = (node: ForgerySubgoal, prefix: string, isLast: boolean): void => {
      if (shownCount >= 10 || visited.has(node.id)) return;
      visited.add(node.id);
      shownCount += 1;
      const connector = isLast ? "└─ " : "├─ ";
      const glyph = renderStatus(theme, node.status, frame, true);
      const bar = progressBar(node.completed, node.total, 5);
      const progress =
        node.total !== undefined && node.total > 0
          ? ` ${theme.fg("dim", `${bar} ${node.completed ?? 0}/${node.total}`)}`
          : "";
      const current = node.current ? ` ${theme.fg("dim", truncate(node.current, 28))}` : "";
      lines.push(
        `${prefix}${connector}${glyph} ${theme.fg("text", theme.bold(node.name))}${progress}${current}`,
      );
      const kids = children.get(node.id) ?? [];
      const kidsPrefix = prefix + (isLast ? "   " : "│  ");
      for (let i = 0; i < kids.length; i++) {
        if (shownCount >= 10) break;
        visit(kids[i], kidsPrefix, i === kids.length - 1);
      }
    };
    for (let i = 0; i < roots.length; i++) {
      if (shownCount >= 10) break;
      visit(roots[i], "", i === roots.length - 1);
    }
    return lines;
  }

  /** Events pane: reverse-chronological, scrollable timeline. */
  #renderEvents(
    width: number,
    focus: ForgeryRun,
    snap: ForgerySnapshot,
    theme: Theme,
  ): string[] {
    const lines: string[] = [];
    const events = [...focus.events]
      .filter((e) => this.#eventPassesFilter(e))
      .reverse()
      .slice(0, 20);
    if (events.length === 0) return lines;
    lines.push(theme.fg("muted", `events (${focus.events.length})`));
    const scroll = this.#scrollPane(
      events.map((e) => this.#renderEventLine(e, theme, snap.now)),
      this.rows - 4,
    );
    lines.push(...scroll);
    return lines;
  }

  /** Render a single event line. */
  #renderEventLine(event: ForgeryEvent, theme: Theme, now: number): string {
    const time = new Date(event.createdAt).toTimeString().slice(0, 5);
    const { glyph, color } = this.#eventGlyphColor(event.level);
    const timePart = this.relativeTime ? this.#relativeTime(event.createdAt, now) : time;
    return `  ${theme.fg(color, glyph)} ${theme.fg("dim", timePart)} ${theme.fg("text", event.message)}`;
  }

  /** Glyph + color for an event level. */
  #eventGlyphColor(level: string): { glyph: string; color: ThemeColor } {
    switch (level) {
      case "error":
        return { glyph: "✗", color: "error" };
      case "success":
        return { glyph: "✓", color: "success" };
      case "warning":
        return { glyph: "⚠", color: "warning" };
      case "info":
      default:
        return { glyph: "▸", color: "accent" };
    }
  }

  /** Glyph + color for an item kind. */
  #itemGlyphColor(kind: string): { glyph: string; color: ThemeColor } {
    switch (kind) {
      case "tool":
        return { glyph: "▶", color: "accent" };
      case "agent":
        return { glyph: "🤖", color: "muted" };
      case "extension":
        return { glyph: "⚙", color: "dim" };
      case "custom":
      default:
        return { glyph: "•", color: "muted" };
    }
  }

  /** Filter events by the current eventFilter. */
  #eventPassesFilter(event: ForgeryEvent): boolean {
    if (this.eventFilter === "all") return true;
    if (this.eventFilter === "errors") return event.level === "error";
    if (this.eventFilter === "agents") return event.message.includes("agent");
    if (this.eventFilter === "phases") return event.message.includes("phase");
    return true;
  }

  /** Items pane: deliverables/artifacts produced by the run. */
  #renderItems(
    width: number,
    focus: ForgeryRun,
    snap: ForgerySnapshot,
    theme: Theme,
  ): string[] {
    const lines: string[] = [];
    const items = focus.items;
    if (items.length === 0) return lines;
    lines.push(theme.fg("muted", `items (${items.length})`));
    items.slice(0, 10).forEach((item) => {
      const { glyph, color } = this.#itemGlyphColor(item.kind);
      const time = item.updatedAt ? new Date(item.updatedAt).toTimeString().slice(0, 5) : "";
      const progress =
        item.total !== undefined && item.completed !== undefined
          ? ` ${theme.fg("dim", `${item.completed}/${item.total}`)}`
          : "";
      lines.push(
        `  ${theme.fg(color, glyph)} ${theme.fg("dim", time)} ${theme.fg("text", item.label)}${progress}`,
      );
    });
    return lines;
  }

  /** Render relative time (+42s) from a timestamp. */
  #relativeTime(createdAt: number, now: number): string {
    const diff = now - createdAt;
    if (diff < 0) return `+0s`;
    const s = Math.floor(diff / 1000);
    if (s < 60) return `+${s}s`;
    const m = Math.floor(s / 60);
    return `+${m}m${s % 60}s`;
  }

  /** Scroll a list of rendered lines to fit `height` rows, applying `this.scrollOffset`.
   *  Returns the visible slice and keeps `this.scrollOffset` clamped. */
  #scrollPane(lines: string[], height: number): string[] {
    const maxOffset = Math.max(0, lines.length - height);
    this.scrollOffset = Math.max(0, Math.min(this.scrollOffset, maxOffset));
    return lines.slice(this.scrollOffset, this.scrollOffset + height);
  }

  /** Scroll the focused pane by `rows` (positive = down). */
  scrollPage(rows: number = 1): void {
    this.scrollOffset += rows;
  }

  /** Scroll to the top of the focused pane. */
  scrollTop(): void {
    this.scrollOffset = 0;
  }

  /** Scroll to the bottom of the focused pane. */
  scrollBottom(): void {
    this.scrollOffset = Number.MAX_SAFE_INTEGER;
  }

  #renderSettings(width: number): string[] {
    const theme = this.theme;
    const lines: string[] = [
      theme.fg("text", theme.bold("⌘ forgery settings")),
      theme.fg("dim", "read-only · host call registry + agent runner config"),
      "",
      theme.fg("muted", "host calls exposed to forgery programs:"),
      ...this.opts.hostCalls.map((c) => `  ${theme.fg("toolTitle", c)}`),
      "",
      theme.fg("muted", "agent runner:"),
      `  pi binary   ${theme.fg("text", this.opts.agentConfig.piBinary)}`,
      `  concurrency ${theme.fg("text", String(this.opts.agentConfig.maxConcurrent))}`,
      "",
      theme.fg("dim", "press 1 to return to activity, esc to close"),
    ];
    return this.#pad(lines, width, 24);
  }

  #filteredAgents(
    agents: ForgeryAgentRecord[],
    filter: "all" | "active" | "completed" | "failed",
    text = "",
  ): ForgeryAgentRecord[] {
    let result = agents;
    if (filter !== "all") {
      switch (filter) {
        case "active":
          result = result.filter((a) => a.status === "running" || a.status === "queued");
          break;
        case "completed":
          result = result.filter((a) => a.status === "completed");
          break;
        case "failed":
          result = result.filter(
            (a) => isFailure(a) || a.status === "stopped",
          );
          break;
        default:
          break;
      }
    }
    if (text) {
      const t = text.toLowerCase();
      result = result.filter(
        (a) =>
          a.name.toLowerCase().includes(t) ||
          a.task.toLowerCase().includes(t) ||
          a.status.toLowerCase().includes(t),
      );
    }
    return result;
  }

  /** Build a depth-first agent tree from a flat list, using parentId for nesting. */
  #buildAgentTree(
    agents: ForgeryAgentRecord[],
  ): { agent: ForgeryAgentRecord; depth: number; isLast: boolean }[] {
    const byId = new Map(agents.map((a) => [a.id, a]));
    const children = new Map<string, ForgeryAgentRecord[]>();
    const roots: ForgeryAgentRecord[] = [];
    for (const a of agents) {
      if (a.parentId && byId.has(a.parentId)) {
        const kids = children.get(a.parentId) ?? [];
        kids.push(a);
        children.set(a.parentId, kids);
      } else {
        roots.push(a);
      }
    }
    const result: { agent: ForgeryAgentRecord; depth: number; isLast: boolean }[] = [];
    const visit = (agent: ForgeryAgentRecord, depth: number, isLast: boolean): void => {
      result.push({ agent, depth, isLast });
      const kids = children.get(agent.id) ?? [];
      for (let i = 0; i < kids.length; i++) visit(kids[i], depth + 1, i === kids.length - 1);
    };
    // Failure first (goal 41 C2): a failure anywhere in a branch lifts the
    // whole branch; children stay under their parent. Array.prototype.sort is stable, so ties keep store order.
    const RANK: Record<string, number> = {
      failed: 0, timed_out: 0, unavailable: 0, running: 1, queued: 2, stopped: 3, blocked: 3, completed: 4,
    };
    const hasFailure = (a: ForgeryAgentRecord): boolean =>
      isFailure(a) || (children.get(a.id) ?? []).some(hasFailure);
    const rank = (a: ForgeryAgentRecord) => (hasFailure(a) ? 0 : RANK[a.status] ?? 3);
    for (const siblings of [roots, ...children.values()]) siblings.sort((a, b) => rank(a) - rank(b));
    for (let i = 0; i < roots.length; i++) visit(roots[i], 0, i === roots.length - 1);
    return result;
  }

  #pad(lines: string[], width: number, maxRows: number): string[] {
    const body = lines.slice(0, maxRows).map((l) => truncateToWidth(l, width, "…"));
    while (body.length < maxRows) body.push("");
    return body;
  }

  /** Render the full-screen agent inspection drawer modal (SG-26). */
  #renderInspector(width: number): string[] {
    const snap = this.opts.snapshot();
    const theme = this.theme;
    const agent = snap.agents.find((a) => a.id === this.inspectingAgentId);

    if (!agent) {
      const emptyLines = [
        theme.fg("error", "agent not found or deleted"),
        "",
        theme.fg("dim", "press esc or enter to return"),
      ];
      return panel(emptyLines, { title: "🔍 agent inspector", width });
    }

    const lines: string[] = [];
    const frame = Math.floor(snap.now / 80) % 10;
    const glyph =
      agent.status === "running"
        ? renderStatus(theme, agent.status, frame, true)
        : colorStatus(theme, agent.status);

    const isErrored =
      isFailure(agent) || agent.status === "stopped";
    const statusColor = isErrored ? "error" : agent.status === "completed" ? "success" : "accent";
    // Glyph AND word, so status never relies on colour alone (goal 41 C6).
    const statusBadge = `status: ${glyph} ${theme.fg(statusColor, statusWord(agent.status))}`;

    const elapsed = agentElapsed(agent, snap.now);
    const durStr = elapsed !== undefined ? formatDuration(elapsed) : "—";
    const { tokens, cost } = agentUsageCells(agent);

    // ── Header / Meta ────────────────────────────────────────────────────────
    lines.push(
      `${theme.fg("text", theme.bold(agent.name))}  ·  ${statusBadge}  ·  ${theme.fg("dim", `id: ${agent.id}`)}`,
    );
    lines.push(
      theme.fg(
        "dim",
        `time: ${durStr} · turns: ${agent.turns ?? 0} · tool calls: ${agent.toolCalls ?? 0} · tokens: ${tokens} · cost: ${cost}`,
      ),
    );
    lines.push("");

    // ── Task / Objective ────────────────────────────────────────────────────
    lines.push(theme.fg("muted", theme.bold("objective:")));
    for (const line of (agent.task ?? "(none)").split("\n")) {
      const wrapped = wrapTextWithAnsi(line, Math.max(10, width - 8));
      for (const w of wrapped) lines.push(`  ${theme.fg("text", w)}`);
    }
    lines.push("");

    // ── Recent Activity / Tool Calls Stream ────────────────────────────────
    lines.push(theme.fg("muted", theme.bold("recent tool actions:")));
    if (agent.recentCalls && agent.recentCalls.length > 0) {
      for (const call of agent.recentCalls) {
        const badge = call.status === "failed" ? theme.fg("error", "✗") : call.status === "running" ? renderStatus(theme, "running", frame, true) : theme.fg("success", "✓");
        const targetStr = call.target ? ` · ${call.target}` : "";
        lines.push(`  ${badge} ${theme.fg("text", call.tool)}${theme.fg("dim", targetStr)}`);
      }
    } else {
      const currentAction = agent.current ? oneLine(agent.current) : "(none)";
      lines.push(`  ${theme.fg(isErrored ? "error" : "accent", currentAction)}`);
    }
    lines.push("");

    // ── Error (if any) ──────────────────────────────────────────────────────
    if (agent.error) {
      lines.push(theme.fg("error", theme.bold("error trace:")));
      for (const line of agent.error.split("\n")) {
        const wrapped = wrapTextWithAnsi(line, Math.max(10, width - 8));
        for (const w of wrapped) lines.push(`  ${theme.fg("error", w)}`);
      }
      lines.push("");
    }

    // ── Structured Output / Result ──────────────────────────────────────────
    if (agent.value !== undefined) {
      lines.push(theme.fg("success", theme.bold("structured result:")));
      const jsonVal = safeJson(agent.value);
      for (const line of jsonVal.split("\n")) {
        const wrapped = wrapTextWithAnsi(line, Math.max(10, width - 8));
        for (const w of wrapped) lines.push(`  ${theme.fg("text", w)}`);
      }
      lines.push("");
    }

    // ── Transcript / Output Text ────────────────────────────────────────────
    if (agent.text) {
      lines.push(theme.fg("muted", theme.bold("transcript / output:")));
      for (const line of agent.text.split("\n")) {
        const wrapped = wrapTextWithAnsi(line, Math.max(10, width - 8));
        for (const w of wrapped) lines.push(`  ${theme.fg("dim", w)}`);
      }
    }

    // Height-aware scrolling for drawer
    const maxVisibleRows = Math.max(6, this.rows - 6);
    const maxOffset = Math.max(0, lines.length - maxVisibleRows);
    this.inspectScrollOffset = Math.max(0, Math.min(this.inspectScrollOffset, maxOffset));

    const visibleSlice = lines.slice(this.inspectScrollOffset, this.inspectScrollOffset + maxVisibleRows);
    if (this.inspectScrollOffset > 0) {
      visibleSlice.unshift(theme.fg("muted", `  ↑ ${this.inspectScrollOffset} more lines above`));
    }
    if (this.inspectScrollOffset + maxVisibleRows < lines.length) {
      visibleSlice.push(
        theme.fg("muted", `  ↓ ${lines.length - (this.inspectScrollOffset + maxVisibleRows)} more lines below`),
      );
    }

    const hint = theme.fg("muted", hintFor("inspector"));
    return panel(visibleSlice, { title: `🔍 agent: ${agent.name}`, bottom: hint, width });
  }

}

/** A seek-safe scrolling viewport: keeps a selection visible within a fixed
 *  number of rows, with scroll indicators. Reused by the widget transcript
 *  (SG-22) and the dashboard panes. */
export class ScrollView {
  private offset = 0;
  constructor(
    /** Items to render. */
    readonly items: string[],
    /** Number of rows available. */
    readonly height: number,
    /** Index of the selected item. */
    public selectedIndex = 0,
  ) {}

  /** Number of items not visible above the fold. */
  get above(): number {
    return Math.max(0, this.offset);
  }
  /** Number of items not visible below the fold. */
  get below(): number {
    return Math.max(0, this.items.length - this.offset - this.height);
  }
  /** Whether anything is scrolled above the fold. */
  get canScrollUp(): boolean {
    return this.offset > 0;
  }
  /** Whether anything is scrolled below the fold. */
  get canScrollDown(): boolean {
    return this.offset < Math.max(0, this.items.length - this.height);
  }

  /** Scroll so that the given index is visible, clamping the offset. */
  reveal(index: number): void {
    if (index < 0) index = 0;
    if (index >= this.items.length) index = this.items.length - 1;
    if (index < this.offset) this.offset = index;
    else if (index >= this.offset + this.height) this.offset = index - this.height + 1;
    this.selectedIndex = index;
  }

  /** Scroll up/down by n rows, keeping the selection visible. */
  scrollBy(delta: number): void {
    this.selectedIndex = Math.max(0, Math.min(this.items.length - 1, this.selectedIndex + delta));
    this.reveal(this.selectedIndex);
  }

  /** Page up/down by roughly a page. */
  page(delta: number): void {
    this.scrollBy(delta * Math.max(1, this.height - 1));
  }

  /** Visible slice of items, ready to render. */
  visible(): string[] {
    return this.items.slice(this.offset, this.offset + this.height);
  }

}
