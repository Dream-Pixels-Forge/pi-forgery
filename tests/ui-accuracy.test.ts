/**
 * Goal 41 — B1–B3: numbers shown in the UI must match the store.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ForgeryActivityStore } from "../src/activity/store.js";
import { agentStatusCounts, formatStatusMetrics, summarizeStatus } from "../src/ui/format.js";
import { renderSurface, scenario, stripTheme } from "./helpers/uiGolden.js";

const STATUSES = ["running", "queued", "completed", "failed", "stopped", "timed_out", "unavailable", "blocked"] as const;

function storeWithAgents(statuses: readonly string[], usage?: { input: number; output: number; cost: number }) {
  const store = new ForgeryActivityStore();
  store.start("run-1", { name: "demo" });
  statuses.forEach((status, i) =>
    store.addAgent({
      id: `a${i}`, name: `a${i}`, task: "t", status: status as any, runId: "run-1",
      startedAt: 0, updatedAt: 0, usage,
    } as any),
  );
  return store;
}

test("B1 agentStatusCounts covers every status: counts sum to the total", () => {
  const store = storeWithAgents(STATUSES);
  const counts = agentStatusCounts(store.snapshot().agents);
  assert.equal(counts.reduce((n, c) => n + c.count, 0), STATUSES.length);
  assert.ok(counts.every((c) => c.count > 0), "no zero chips");
});

test("B1 stopped is not reported as failed", () => {
  const counts = agentStatusCounts(storeWithAgents(["failed", "stopped"]).snapshot().agents);
  assert.equal(counts.length, 2);
});

test("B1 dashboard summary chips add up to the agent total", () => {
  const { snap, ctx } = scenario("five-mixed-agents");
  const text = renderSurface("dashboard", snap, ctx, 120).map(stripTheme).join("\n");
  const m = text.match(/(\d+) agents \(([^)]*)\)/);
  assert.ok(m, "summary present");
  const sum = [...m![2].matchAll(/(\d+)/g)].reduce((n, x) => n + Number(x[1]), 0);
  assert.equal(sum, Number(m![1]));
});

test("B2 run summary includes agents and their usage", () => {
  const store = storeWithAgents(["running", "completed"], { input: 1000, output: 500, cost: 0.25 });
  const summary = summarizeStatus(store.snapshot(), () => 1000);
  assert.equal(summary.agents, 2);
  assert.equal(summary.tokens, 3000);
  assert.equal(summary.cost, 0.5);
  const text = formatStatusMetrics(summary);
  assert.match(text, /2 agents/);
  assert.doesNotMatch(text, /\b0 calls\b/);
});

test("B2 zero counts are hidden, never shown as `0 calls · 0 tok`", () => {
  const store = storeWithAgents([]);
  const text = formatStatusMetrics(summarizeStatus(store.snapshot(), () => 1000));
  assert.doesNotMatch(text, /\b0 (calls|tok)\b/);
});
