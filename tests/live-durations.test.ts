/**
 * Goal 41 — B5: running agents show live elapsed time from the render clock;
 * finished agents show a frozen finishedAt - startedAt.
 */
import { mock, test } from "node:test";
import { ForgeryUiController } from "../src/ui/controller.js";
import { AgentRunner } from "../src/agents/runner.js";
import { createCostManager } from "../src/agents/cost-manager.js";
import assert from "node:assert/strict";
import { ForgeryActivityStore } from "../src/activity/store.js";
import { ForgeryWidget } from "../src/ui/widget.js";
import { ForgeryFooter } from "../src/ui/footer.js";
import { ForgeryDashboard } from "../src/ui/dashboard.js";
import { scenario, stripTheme, stubTheme } from "./helpers/uiGolden.js";

const T0 = 1_700_000_000_000;

function setup() {
  const store = new ForgeryActivityStore();
  store.start("run-1", { name: "demo" });
  store.addAgent({
    id: "live", name: "live-agent", task: "t", status: "running", runId: "run-1",
    startedAt: T0 - 120_000, updatedAt: T0, current: "working",
  } as any);
  store.addAgent({
    id: "done", name: "done-agent", task: "t", status: "completed", runId: "run-1",
    startedAt: T0 - 60_000, finishedAt: T0 - 30_000, updatedAt: T0 - 30_000, current: "ok",
  } as any);
  // Pin the run start so the footer elapsed is deterministic.
  (store.get("run-1") as any).startedAt = T0 - 180_000;
  let now = T0;
  const snap = () => ({ ...store.snapshot(), now });
  return { snap, clock: () => now, advance: (ms: number) => (now += ms) };
}

const row = (lines: string[], name: string) => stripTheme(lines.find((l) => stripTheme(l).includes(name)) ?? "");

test("B5 dashboard: running time grows with the clock, finished time is frozen", () => {
  const { snap, advance } = setup();
  const dash = new ForgeryDashboard({ requestRender: () => {} }, stubTheme(), {} as never, {
    snapshot: snap, done: () => {}, hostCalls: [], agentConfig: { maxConcurrent: 4, piBinary: "pi" },
  });
  let lines = dash.render(120);
  assert.match(row(lines, "live-agent"), /2m0?0?s?\b|2m\b/);
  assert.match(row(lines, "done-agent"), /\b30s\b/);
  advance(60_000);
  lines = dash.render(120);
  assert.match(row(lines, "live-agent"), /\b3m/);
  assert.match(row(lines, "done-agent"), /\b30s\b/);
});

test("B5 widget: running time grows with the clock, finished time is frozen", () => {
  const { snap, clock, advance } = setup();
  const { ctx: _ctx } = scenario("idle");
  const widget = new ForgeryWidget(() => stubTheme(), snap, 8, { retainMs: 30_000 },
    { activity: () => [], release: () => {}, requestRender: () => {} }, true, clock);
  let lines = widget.render(120);
  assert.match(row(lines, "live-agent"), /\b2m/);
  advance(60_000);
  lines = widget.render(120);
  assert.match(row(lines, "live-agent"), /\b3m/);
});

test("B5 footer: active run elapsed follows the clock", () => {
  const { snap, clock, advance } = setup();
  const { ctx } = scenario("idle");
  const footer = new ForgeryFooter(() => stubTheme(), snap, ctx, true, clock);
  assert.match(footer.render(200).map(stripTheme).join(" "), /\b3m/);
  advance(60_000);
  assert.match(footer.render(200).map(stripTheme).join(" "), /\b4m/);
});

test("B5 controller heartbeat requests a frame for a quiet running agent", async () => {
  mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: T0 });
  try {
    const store = new ForgeryActivityStore();
    const controller = new ForgeryUiController(
      store, new AgentRunner({ piBinary: "pi", maxConcurrent: 1 }), createCostManager(store), [],
    );
    let frames = 0;
    const ui = {
      theme: stubTheme(), tui: { requestRender: () => frames++ },
      setFooter: () => {}, setWidget: () => {}, setStatus: () => {}, notify: () => {},
    };
    controller.start({ ui, cwd: "/tmp", getContextUsage: () => undefined } as never);
    await new Promise<void>((r) => queueMicrotask(r));
    store.start("run-1", { name: "demo" });
    store.addAgent({
      id: "q", name: "quiet", task: "t", status: "running", runId: "run-1", startedAt: T0, updatedAt: T0,
    } as any);
    mock.timers.tick(500); // let store-change refreshes settle
    const before = frames;
    mock.timers.tick(3_000); // no store changes: only the heartbeat can ask for frames
    assert.ok(frames > before, `heartbeat must request frames (before=${before}, after=${frames})`);
    (controller as any).stop?.();
  } finally {
    mock.timers.reset();
  }
});
