/**
 * pi-forgery — widget column budget (goal 41 follow-ups).
 *
 * 1. Agent rows must use the card's whole inner width. They used to come up one
 *    column short, leaving a blank column before the right border.
 * 2. On narrow terminals the activity text is what the operator reads, so
 *    turns/calls are dropped before the activity is squeezed.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { ForgeryActivityStore } from "../src/activity/store.js";
import { ForgeryWidget } from "../src/ui/widget.js";

const ANSI: Record<string, string> = {
  accent: "32",
  muted: "37",
  dim: "90",
  text: "0",
  success: "32",
  error: "31",
  warning: "33",
  border: "36",
};

function stubTheme() {
  return {
    fg: (color: string, text: string) => `\x1b[${ANSI[color] ?? "0"}m${text}\x1b[0m`,
    bg: (_color: string, text: string) => text,
    bold: (text: string) => `\x1b[1m${text}\x1b[0m`,
  } as unknown as import("@earendil-works/pi-coding-agent").Theme;
}

const strip = (line: string) => line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");

/** One running agent with a long activity, turns and tool calls. */
function widgetWithBusyAgent(activity = "reading the specification carefully"): ForgeryWidget {
  const store = new ForgeryActivityStore();
  store.start("run-1", { name: "demo" });
  store.addAgent({
    id: "a-1",
    name: "coder",
    task: "implement",
    status: "running",
    runId: "run-1",
    startedAt: 0,
    updatedAt: 0,
    current: activity,
    turns: 2,
    toolCalls: 4,
  });
  return new ForgeryWidget(
    () => stubTheme(),
    () => store.snapshot(),
    8,
    undefined,
    { activity: () => [], release: () => {}, requestRender: () => {} },
    true,
    () => 17_000,
  );
}

/** The card's agent row (the one naming the agent), ANSI stripped. */
function agentRow(widget: ForgeryWidget, width: number): string {
  const row = widget.render(width).map(strip).find((line) => line.includes("coder"));
  assert.ok(row, `agent row rendered at width ${width}`);
  return row!;
}

test("widget: agent rows fill the card's inner width (no trailing blank column)", () => {
  for (const width of [40, 60, 80, 120]) {
    const row = agentRow(widgetWithBusyAgent(), width);
    assert.equal(visibleWidth(row), width, `row uses the full width at ${width}: ${JSON.stringify(row)}`);
    // `panel` puts exactly one space before the right border; two means a
    // column was left unused.
    assert.ok(!/ {2}│$/.test(row), `no leftover blank column at ${width}: ${JSON.stringify(row)}`);
  }
});

test("widget: narrow rows keep readable activity and drop turns/calls", () => {
  const row = agentRow(widgetWithBusyAgent(), 40);
  assert.ok(!/\bt\d\b/.test(row), `turns dropped at 40 cols: ${JSON.stringify(row)}`);
  assert.ok(
    row.includes("reading the sp"),
    `activity keeps at least 14 characters at 40 cols: ${JSON.stringify(row)}`,
  );
});

test("widget: wide rows still show turns and calls", () => {
  const row = agentRow(widgetWithBusyAgent(), 120);
  assert.match(row, /\bt2\b/, `turns shown at 120 cols: ${JSON.stringify(row)}`);
  assert.match(row, /\s4\s/, `tool calls shown at 120 cols: ${JSON.stringify(row)}`);
});
