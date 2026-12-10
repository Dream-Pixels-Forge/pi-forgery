/**
 * The agent inspector is modal: keys it does not bind must not reach the
 * activity view behind it (e.g. `s` must not silently stop an agent).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ForgeryActivityStore } from "../src/activity/store.js";
import { ForgeryDashboard } from "../src/ui/dashboard.js";
import type { AgentRunner } from "../src/agents/runner.js";

function setup() {
  const store = new ForgeryActivityStore();
  store.start("run-1", { name: "run-1" });
  store.addAgent({
    id: "a1", name: "a1", task: "t", status: "running", runId: "run-1",
    startedAt: Date.now(), updatedAt: Date.now(),
  } as any);
  const calls: string[] = [];
  const runner = {
    stop: (id: string) => { calls.push(`stop:${id}`); },
    retry: async (id: string) => { calls.push(`retry:${id}`); },
  } as unknown as AgentRunner;
  const dash = new ForgeryDashboard(
    { requestRender: () => {} } as never,
    { fg: (_c: string, t: string) => t, bg: (_c: string, t: string) => t, bold: (t: string) => t } as never,
    {} as never,
    { snapshot: () => store.snapshot(), done: () => {}, hostCalls: [], agentConfig: { maxConcurrent: 1, piBinary: "pi" }, runner },
  );
  return { dash, calls };
}

test("inspector swallows unbound keys (s / r do not act on the view behind)", () => {
  const { dash, calls } = setup();
  (dash as any).inspectingAgentId = "a1";
  dash.handleInput("s");
  dash.handleInput("r");
  assert.deepEqual(calls, []);
  assert.equal((dash as any).inspectingAgentId, "a1", "inspector stays open");
});

test("outside the inspector, `s` still stops the focused agent", () => {
  const { dash, calls } = setup();
  dash.handleInput("s");
  assert.deepEqual(calls, ["stop:a1"]);
});
