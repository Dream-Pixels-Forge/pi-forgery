/**
 * pi-forgery — status-line footer (Claude Code style).
 *
 * A compact status line with priority-based responsive segments. Segments are
 * laid out left group (session: model, branch) / right group (activity:
 * context gauge, CI, run). On narrow terminals whole segments are dropped
 * (never mid-text), and alerts (CI failing, handoff) survive at any width.
 *
 * When `footer.lines` is `"auto"` and the segments overflow one line, the
 * footer switches to two lines: line 1 = session, line 2 = activity.
 *
 * Every value comes from the activity store or the live host context — no
 * fabricated telemetry. The controller also mirrors a compact status string
 * into `ctx.ui.setStatus("forgery", …)` so Pi's *built-in* footer shows the
 * live run when another extension reclaims the custom footer slot.
 */

import type { ContextUsage, Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import type { ForgerySnapshot } from "../activity/types";
import type { UiStatus } from "./format";
import {
  effortMeter,
  fit,
  formatPercent,
  formatTokens,
  formatStatusMetrics,
  formatStatusSummary,
  formatStopState,
  progressBar,
  renderStatus,
  runStopState,
  shortenCwd,
  formatModel,
  statusGlyph,
  summarizeStatus,
  vw,
  recentActivityVisible,
} from "./format";

export interface ForgeryFooterContext {
  /** Current git branch, or null if not in a repo. */
  gitBranch: () => string | null;
  /**
   * Live context usage for the active model, or null when unknown.
   * Read on every render — Pi recomputes it on each call.
   */
  contextUsage: () => ContextUsage | null;
  /** The active model id (e.g. "minimax/minimax-m3.1-flash"), or undefined. */
  modelId: () => string | undefined;
  /** Thinking/effort level (Pi's ThinkingLevel), or null. */
  effort: () => string | null;
  /** CI status: "passing" | "failing" | "running" | "none", or null. */
  ciStatus: () => string | null;
  /** Budget status for the active run: { pctUsed, overSoft, overHard }. */
  budgetStatus: () => {
    pctUsed: number;
    overSoft: boolean;
    overHard: boolean;
    /** Spent so far (USD); with `max`, the footer shows `$spent / $max`. */
    spent?: number;
    /** Run budget (USD); 0 or absent means no budget. */
    max?: number;
  } | null;
  /** Working directory of the current session, or undefined when unknown. */
  cwd: () => string | undefined;
}

/** A footer segment: a piece of the status line with a priority and min width. */
interface FooterSegment {
  id: string;
  /** Lower number = kept longer when shrinking. 0 = alert, always kept. */
  priority: number;
  align: "left" | "right";
  /** Minimum visible width this segment needs to be shown at all. */
  minWidth: number;
  /** Render the segment; undefined means hide it. */
  render: () => string | undefined;
}

/** Context-percent colour thresholds. */
const CTX_WARN_PCT = 50;
const CTX_ERROR_PCT = 85;

/**
 * Claude Code–inspired status line with priority-based responsive segments.
 */
export class ForgeryFooter implements Component {
  private theme: () => Theme;
  private snapshot: () => ForgerySnapshot;
  private footerCtx: ForgeryFooterContext;
  /** Whether spinners and transitions are animated. */
  #animations: boolean;
  private clock: () => number;
  /** Footer layout: "auto" | 1 | 2. */
  #lines: "auto" | 1 | 2;
  /** Maximum context compactions before a handoff alert (1..20). */
  #compactMax: number;
  /** ms after a run finishes that the run segment stays in the footer. */
  #retainMs: number;
  /** Timestamp when CI entered "pending" (check in progress), null when not pending. */
  #ciPendingSince: number | null = null;
  /** Timestamp when CI left "pending" (restore animation started), null when not restoring. */
  #ciRestoreStartMs: number | null = null;

  constructor(
    theme: () => Theme,
    snapshot: () => ForgerySnapshot,
    footerCtx: ForgeryFooterContext,
    animations = true,
    clock = Date.now,
    lines: "auto" | 1 | 2 = "auto",
    compactMax = 5,
    retainMs = 30_000,
  ) {
    this.theme = theme;
    this.snapshot = snapshot;
    this.footerCtx = footerCtx;
    this.#animations = animations;
    this.clock = clock;
    this.#lines = lines;
    this.#compactMax = compactMax;
    this.#retainMs = retainMs;
  }

  invalidate(): void {}

  /**
   * Compact status string mirrored into `setStatus("forgery", …)`.
   * Single source of truth (SG-20): built from `summarizeStatus` so the
   * status bar, footer run segment, and widget title always agree.
   */
  statusString(): string {
    const snap = this.snapshot();
    return formatStatusSummary(summarizeStatus(snap, this.clock));
  }

  /** Build the segment list for the current snapshot. */
  #segments(snap: ForgerySnapshot, theme: Theme): FooterSegment[] {
    const usage = this.#readCtxUsage();
    const pct = usage?.percent ?? null;
    const tokens = usage?.tokens ?? null;
    const tokensMax = usage?.contextWindow ?? null;
    const active = snap.runs.find((r) => r.status === "running");
    const recent = snap.runs[0];
    const ciStatus = this.#readCiStatus();
    const model = this.#readModel();
    const effort = this.#readEffort();
    const branch = this.#readBranch();

    const segs: FooterSegment[] = [];

    // ── Left group: session ──────────────────────────────────────────

    segs.push({
      id: "model",
      priority: 3,
      align: "left",
      minWidth: 6,
      render: () => {
        if (!model) return theme.fg("dim", "no-model");
        const meter = effortMeter(effort);
        const text = meter ? `${formatModel(model)} ${meter}` : formatModel(model);
        return theme.fg("accent", text);
      },
    });

    segs.push({
      id: "branch",
      priority: 2,
      align: "left",
      minWidth: 6,
      render: () => {
        if (!branch) return theme.fg("dim", "no-repo");
        return theme.fg("muted", `⎇ ${branch.replace(/[^\x20-\x7E]/g, "")}`);
      },
    });

    segs.push({
      id: "cwd",
      priority: 3,
      align: "left",
      minWidth: 8,
      render: () => {
        const dir = this.#readCwd();
        if (!dir) return undefined;
        return theme.fg("muted", shortenCwd(dir));
      },
    });

    // ── Right group: activity ────────────────────────────────────────

    segs.push({
      id: "ctx",
      priority: 2,
      align: "right",
      minWidth: 8,
      render: () => {
        if (pct === null) return theme.fg("dim", "ctx —");
        const clamped = Math.max(0, Math.min(100, pct));
        const color =
          clamped >= CTX_ERROR_PCT ? "error" : clamped >= CTX_WARN_PCT ? "warning" : "muted";
        const bar = this.#gauge(clamped, 6);
        let extra = `ctx ${bar}`;
        if (tokens !== null && tokensMax !== null) {
          extra += ` ${formatTokens(tokens)}/${formatTokens(tokensMax)}`;
        }
        const compacts = (active?.compacts ?? recent?.compacts ?? 0);
        if (compacts > 0) {
          extra += ` ↻${compacts}/${this.#compactMax}`;
        }
        return theme.fg(color, extra);
      },
    });

    // Handoff alert (priority 0 — survives at any width).
    segs.push({
      id: "handoff",
      priority: 0,
      align: "right",
      minWidth: 10,
      render: () => {
        const compacts = active?.compacts ?? recent?.compacts ?? 0;
        if (compacts >= this.#compactMax) {
          return theme.fg("error", "⚠ handoff");
        }
        return undefined;
      },
    });

    // CI status.
    segs.push({
      id: "ci",
      priority: ciStatus === "failing" ? 0 : ciStatus === "running" || ciStatus === "pending" ? 1 : 3,
      align: "right",
      minWidth: 6,
      render: () => {
        let status = ciStatus;
        if (status === "pending") status = "running";
        if (status === "passing") return theme.fg("success", "✓ CI");
        if (status === "failing") return theme.fg("error", "✗ CI");
        if (status === "running") {
          const frame = Math.floor(this.clock() / 80) % 10;
          const glyph = renderStatus(theme, "running", frame, this.#animations);
          return theme.fg("warning", `${glyph} CI`);
        }
        return undefined;
      },
    });

    // Budget: `$spent / $budget` whenever the run has one (goal 41 C3).
    // Dim below the warning threshold; warning ≥ soft (80 %), error ≥ 100 %.
    // Over the soft threshold it is an alert (priority 0 — survives any width).
    const bs = this.#readBudgetStatus();
    segs.push({
      id: "budget",
      priority: bs && (bs.overSoft || bs.overHard) ? 0 : 3,
      align: "right",
      minWidth: 10,
      render: () => {
        if (!bs) return undefined;
        const usd = (n: number) => `$${n.toFixed(2)}`;
        if (bs.max !== undefined && bs.max > 0 && bs.spent !== undefined) {
          const text = `${usd(bs.spent)} / ${usd(bs.max)}`;
          if (bs.overHard) return theme.fg("error", `⚠ ${text}`);
          if (bs.overSoft) return theme.fg("warning", `⚠ ${text}`);
          return theme.fg("dim", text);
        }
        // Older accessors without amounts: percentage alert only.
        if (bs.overHard) return theme.fg("error", `⚠ budget ${bs.pctUsed.toFixed(0)}%`);
        if (bs.overSoft) return theme.fg("warning", `⚠ budget ${bs.pctUsed.toFixed(0)}%`);
        return undefined;
      },
    });

    // Active run / recent run segment: `◐ demo · 12 calls · 1.2k tok · $0.42 · 3m12s`.
    // Duration shows elapsed time for an active run, wall time for a finished one.
    // A finished run leaves the footer after the retention window (same policy
    // as the widget) — previously it stayed forever.
    const runVisible = recentActivityVisible(snap, this.#retainMs, this.clock());
    segs.push({
      id: "run",
      // A just-stopped run keeps active priority: "why did it stop" matters.
      priority: active || (recent && runStopState(recent, snap.agents)) ? 1 : recent ? 2 : 4,
      align: "right",
      minWidth: 8,
      render: () => {
        const target = active ?? recent;
        if (!target || !runVisible) return undefined;
        const summary = summarizeStatus(snap, this.clock);
        const glyph = active
          ? renderStatus(theme, "running", Math.floor(this.clock() / 80) % 10, this.#animations)
          : summary.stop
            ? theme.fg(summary.stop.exiting > 0 ? "warning" : "muted", summary.glyph)
            : colorStatusForSnapshot(target.status, theme);
        const metrics = formatStatusMetrics(summary);
        // Aborted runs say how they are winding down (goal 41 C1).
        const statusText = active
          ? ""
          : summary.stop
            ? ` ${formatStopState(summary.stop)}`
            : ` ${target.status}`;
        // The glyph has its own colour, so colour the rest separately.
        return `${glyph} ${theme.fg("text", `${theme.bold(target.name)}${metrics ? ` · ${metrics}` : ""}${statusText}`)}`;
      },
    });

    return segs;
  }

  /** Render at `width` columns, possibly splitting into two lines. */
  render(width: number): string[] {
    const snap = this.snapshot();
    const theme = this.theme();
    const segs = this.#segments(snap, theme);

    const measured = segs.map((s) => {
      const rendered = s.render() ?? "";
      return { ...s, rendered, width: vw(rendered) };
    });

    const left = measured.filter((s) => s.align === "left");
    const right = measured.filter((s) => s.align === "right");

    const joinWithGap = (parts: string[]): string => parts.filter(Boolean).join("  ·  ");

    const all = joinWithGap([...left.map((s) => s.rendered), ...right.map((s) => s.rendered)].filter(Boolean));
    if (vw(all) <= width) {
      return [fit(all, width)];
    }

    // Two-line mode: line 1 = session (left group), line 2 = activity (right group).
    if (this.#lines === "auto" || this.#lines === 2) {
      const line1 = joinWithGap(left.map((s) => s.rendered));
      const line2 = joinWithGap(right.map((s) => s.rendered));
      if (vw(line1) <= width && vw(line2) <= width) {
        return [fit(line1, width), fit(line2, width)];
      }
    }

    // Still overflowing: keep alerts (priority 0), then add the remaining
    // segments most-important first (lowest number), skipping any that do
    // not fit. Original left/right order is preserved in the output.
    const order = (s: { id: string }) => measured.findIndex((m) => m.id === s.id);
    const lineOf = (segsIn: typeof measured): string =>
      joinWithGap(
        [...segsIn]
          .sort((a, b) => order(a) - order(b))
          .filter((s) => s.rendered)
          .sort((a, b) => (a.align === b.align ? 0 : a.align === "left" ? -1 : 1))
          .map((s) => s.rendered),
      );
    let kept = measured.filter((s) => s.priority === 0);
    const droppable = measured
      .filter((s) => s.priority > 0)
      .sort((a, b) => a.priority - b.priority || measured.indexOf(a) - measured.indexOf(b));
    for (const seg of droppable) {
      const trial = [...kept, seg];
      if (vw(lineOf(trial)) <= width) {
        kept = trial;
      } else if (seg.id === "run" && seg.priority === 1) {
        // A live or just-stopped run is shortened rather than dropped.
        const room = width - (kept.length > 0 ? vw(lineOf(kept)) + vw(joinWithGap(["x", "x"])) - 2 : 0);
        if (room >= seg.minWidth) kept = [...kept, { ...seg, rendered: fit(seg.rendered, room) }];
      }
    }
    return [fit(lineOf(kept), width)];
  }

  /** Compact progress bar with thresholds: `ctx ▰▰▰▱ 72%`. */
  #gauge(pct: number, cells = 6): string {
    const clamped = Math.max(0, Math.min(100, pct));
    const filled = Math.round((clamped / 100) * cells);
    const empty = cells - filled;
    return `[${"█".repeat(filled)}${"░".repeat(empty)}] ${formatPercent(clamped)}`;
  }

  /** Read live context usage, degrading on invalid context. */
  #readCtxUsage(): ContextUsage | null {
    try {
      return this.footerCtx.contextUsage();
    } catch {
      return null;
    }
  }

  /** Read live CI status, degrading on invalid context. */
  #readCiStatus(): string | null {
    try {
      return this.footerCtx.ciStatus();
    } catch {
      return null;
    }
  }

  /** Read live budget status, degrading on invalid context. */
  #readBudgetStatus(): ReturnType<ForgeryFooterContext["budgetStatus"]> {
    try {
      return this.footerCtx.budgetStatus();
    } catch {
      return null;
    }
  }

  /** Read live model id, degrading on invalid context. */
  #readModel(): string | undefined {
    try {
      return this.footerCtx.modelId();
    } catch {
      return undefined;
    }
  }

  /** Read live effort, degrading on invalid context. */
  #readEffort(): string | null {
    try {
      return this.footerCtx.effort();
    } catch {
      return null;
    }
  }

  /** Read live branch, degrading on invalid context. */
  #readBranch(): string | null {
    try {
      return this.footerCtx.gitBranch();
    } catch {
      return null;
    }
  }

  /** Read live working directory, degrading on invalid context. */
  #readCwd(): string | undefined {
    try {
      return this.footerCtx.cwd();
    } catch {
      return undefined;
    }
  }
}

/** Colour for a static (non-running) status glyph. */
function colorStatusForSnapshot(status: string, theme: Theme): string {
  const map: Record<string, string> = {
    completed: "success",
    failed: "error",
    cancelled: "muted",
    stopped: "muted",
    queued: "dim",
    pending: "muted",
    blocked: "warning",
    timed_out: "error",
    unavailable: "warning",
  };
  return theme.fg((map[status] ?? "dim") as ThemeColor, statusGlyph(status as UiStatus));
}

/**
 * Mount the footer on an ExtensionUIContext. Pass `undefined` to restore the
 * built-in footer.
 */
export function mountFooter(
  ui: {
    setFooter: (
      factory:
        | ((theme: Theme, ...a: unknown[]) => Component & { dispose?(): void })
        | undefined,
    ) => void;
    setStatus: (key: string, text: string | undefined) => void;
  },
  footer: ForgeryFooter | undefined,
): void {
  if (!footer) {
    ui.setFooter(undefined);
    return;
  }
  ui.setFooter((theme: Theme, ..._args: unknown[]) => footer);
}
