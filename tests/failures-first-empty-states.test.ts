/**
 * Goal 41 — C2 (failures first, inline error) and C4 (empty/idle copy).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { visibleWidth as vw } from "@earendil-works/pi-tui";
import { ForgeryActivityStore } from "../src/activity/store.js";
import { ForgeryDashboard } from "../src/ui/dashboard.js";
import { renderSurface, scenario, stripTheme, stubTheme, WIDTHS } from "./helpers/uiGolden.js";

const rowOrder = (lines: string[]) =>
  lines.map((l) => l.match(/\bagent-\d\b/)?.[0]).filter((x): x is string => !!x);

test("C2 failed agents sort first, then running, queued, stopped, completed", () => {
  const { snap, ctx } = scenario("five-mixed-agents");
  const lines = renderSurface("dashboard", snap, ctx, 120).map(stripTheme);
  // agent-2 failed, agent-0 running, agent-3 queued, agent-4 blocked/stopped, agent-1 completed
  assert.deepEqual(rowOrder(lines), ["agent-2", "agent-0", "agent-3", "agent-4", "agent-1"]);
});

function storeWithFailure() {
  const store = new ForgeryActivityStore();
  store.start("run-1", { name: "demo" });
  const base = { task: "t", runId: "run-1", startedAt: 0, updatedAt: 0 };
  store.addAgent({ ...base, id: "ok", name: "ok-agent", status: "completed" } as any);
  store.addAgent({
    ...base, id: "bad", name: "bad-agent", status: "failed",
    error: "exit 1: 2 failing\n  at test/auth.test.ts:12",
  } as any);
  store.addAgent({ ...base, id: "kid", name: "kid-agent", status: "completed", parentId: "ok" } as any);
  return store;
}

for (const w of WIDTHS) {
  test(`C2 failed agent shows its first error line under its row @ ${w}`, () => {
    const { ctx } = scenario("idle");
    const lines = renderSurface("dashboard", storeWithFailure().snapshot(), ctx, w).map(stripTheme);
    const i = lines.findIndex((l) => l.includes("bad-agent"));
    assert.ok(i >= 0, lines.join("\n"));
    assert.match(lines[i + 1], /exit 1/, lines.join("\n"));
    assert.doesNotMatch(lines.join("\n"), /test\/auth\.test\.ts/, "only the first error line");
    for (const l of lines) assert.equal(vw(l), w, JSON.stringify(l));
  });
}

test("C2 children stay under their parent after sorting", () => {
  const { ctx } = scenario("idle");
  const lines = renderSurface("dashboard", storeWithFailure().snapshot(), ctx, 120).map(stripTheme);
  const names = lines.map((l) => l.match(/\b(ok|bad|kid)-agent\b/)?.[0]).filter(Boolean);
  assert.deepEqual(names, ["bad-agent", "ok-agent", "kid-agent"]);
});

test("C2 focus index targets the agent shown at that row (stop/retry)", () => {
  const store = storeWithFailure();
  let stopped: string | undefined;
  const dash = new ForgeryDashboard({ requestRender: () => {} } as never, stubTheme(), {} as never, {
    snapshot: () => store.snapshot(),
    done: () => {},
    hostCalls: [],
    agentConfig: { maxConcurrent: 4, piBinary: "pi" },
    runner: { stop: (id: string) => { stopped = id; }, retry: async () => {} } as never,
  });
  (dash as any).entityIndex = 0;
  dash.stopFocusedAgent();
  assert.equal(stopped, "bad", "row 0 is the failed agent");
});

for (const w of WIDTHS) {
  test(`C4 dashboard with no runs explains what to do @ ${w}`, () => {
    const { snap, ctx } = scenario("idle");
    const text = renderSurface("dashboard", snap, ctx, w).map(stripTheme).join("\n");
    assert.match(text, /No runs yet/);
    if (w >= 80) assert.match(text, /forgery_exec activity appears here/);
  });
}

test("C4 a run with nothing yet says it is waiting", () => {
  const store = new ForgeryActivityStore();
  store.start("run-1", { name: "demo" });
  const { ctx } = scenario("idle");
  const text = renderSurface("dashboard", store.snapshot(), ctx, 120).map(stripTheme).join("\n");
  assert.match(text, /Waiting for the first call/);
});

test("C4 widget idle line points at the dashboard", () => {
  const { snap, ctx } = scenario("idle");
  const text = renderSurface("widget", snap, ctx, 120).map(stripTheme).join("\n");
  assert.match(text, /forgery · idle/);
  assert.match(text, /no runs yet/);
});
