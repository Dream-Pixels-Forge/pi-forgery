/**
 * One-off evidence renderer for goal 41 (dev-notes/goals/41-ui-ux-accuracy-plan.md).
 * Renders the real /forgery dashboard and the activity widget with three
 * parallel agents, asserts that every line is exactly the terminal width, and
 * writes the text captures that are turned into PNGs. Not part of the test suite.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { ForgeryActivityStore } from "../../../../src/activity/store.js";
import { ForgeryDashboard } from "../../../../src/ui/dashboard.js";
import { ForgeryWidget } from "../../../../src/ui/widget.js";
import type { AgentRunner } from "../../../../src/agents/runner.js";

const ANSI: Record<string, string> = {
  accent: "32", muted: "37", dim: "90", text: "0",
  success: "32", error: "31", warning: "33", border: "36",
};

const theme = {
  fg: (color: string, text: string) => `\x1b[${ANSI[color] ?? "0"}m${text}\x1b[0m`,
  bg: (_color: string, text: string) => text,
  bold: (text: string) => `\x1b[1m${text}\x1b[0m`,
} as never;

const runner = { stop: () => undefined, retry: async () => undefined } as unknown as AgentRunner;

// Captures must be reproducible: the spinner frame and every duration derive from
// the clock, so pin it while rendering to an arbitrary fixed instant.
const FIXED_NOW = 1_700_000_000_000;
const realNow = Date.now;
function withFixedClock<T>(render: () => T): T {
  Date.now = () => FIXED_NOW;
  try {
    return render();
  } finally {
    Date.now = realNow;
  }
}

const store = new ForgeryActivityStore();
const now = FIXED_NOW;
store.start("run-demo", { name: "goal 41 - three parallel agents" });

const agents = [
  { id: "a-1", name: "planner", current: "reading the spec", up: 42_000, usage: { input: 1200, output: 800, cost: 0.03 } },
  { id: "a-2", name: "coder", current: "editing src/ui/dashboard.ts", up: 31_000, usage: { input: 900, output: 2400, cost: 0.05 } },
  { id: "a-3", name: "reviewer", current: "checking the diff", up: 17_000, usage: { input: 600, output: 300, cost: 0.01 } },
];

for (const agent of agents) {
  store.addAgent({
    id: agent.id,
    name: agent.name,
    task: `task for ${agent.name}`,
    status: "running",
    runId: "run-demo",
    startedAt: now - agent.up,
    updatedAt: now,
    current: agent.current,
    turns: 2,
    toolCalls: 4,
    usage: agent.usage as never,
  });
}

const dash = new ForgeryDashboard({ requestRender: () => {} } as never, theme, {} as never, {
  snapshot: () => store.snapshot(),
  done: () => {},
  hostCalls: ["pi.read", "pi.bash"],
  agentConfig: { maxConcurrent: 4, piBinary: "pi" },
  runner,
});

const widget = new ForgeryWidget(
  () => theme,
  () => store.snapshot(),
  8,
  undefined,
  { activity: () => [], release: () => {}, requestRender: () => {} },
  false,
  () => now,
);

const strip = (line: string) => line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
const dir = "dev-notes/evidence/goal-41";
mkdirSync(dir, { recursive: true });

let failed = false;

function capture(surface: "dashboard" | "widget", width: number, render: () => string[]): void {
  const lines = withFixedClock(render).map(strip);
  const bad = lines.filter((line) => [...line].length !== width);
  if (bad.length > 0) {
    failed = true;
    console.error(`${surface} width ${width}: ${bad.length} line(s) not exactly ${width} cells`);
    bad.slice(0, 3).forEach((line) => console.error(`  [${[...line].length}] ${line}`));
  }
  writeFileSync(`${dir}/${surface}-3-agents-${width}.txt`, `${lines.join("\n")}\n`);
  console.log(
    `${surface} width=${width} lines=${lines.length} frameInvariant=${bad.length === 0 ? "PASS" : "FAIL"}`,
  );
}

// /forgery is a full-screen surface: 80 and 120 columns.
for (const width of [80, 120]) capture("dashboard", width, () => dash.render(width));
// The widget sits above the editor and is the surface narrowed in 0.5.1.
for (const width of [40, 80, 120]) capture("widget", width, () => widget.render(width));

if (failed) process.exit(1);
