/**
 * Goal 41 — B6: overlapping host calls in different namespaces, run through
 * the real runtime proxy, must stay distinct all the way to the UI.
 * Locks in the shared call-id counter fix (6920c74).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildParallelCallsSnapshot, renderSurface, scenario, stripTheme } from "./helpers/uiGolden.js";

test("B6 parallel calls: unique ids and correct final status per call", async () => {
  const snap = await buildParallelCallsSnapshot();
  const calls = snap.runs[0].calls;
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls.map((c) => c.id)).size, 3, "call ids unique");
  const status = Object.fromEntries(calls.map((c) => [c.ref, c.status]));
  assert.deepEqual(status, {
    "pi.read": "running", // still pending when the program returned
    "pi.bash": "failed",
    "agents.run": "completed",
  });
});

test("B6 parallel calls: footer and widget show the real call count", () => {
  const { snap, ctx } = scenario("parallel-calls");
  const footer = renderSurface("footer", snap, ctx, 120).map(stripTheme).join(" ");
  assert.match(footer, /\b3 calls\b/, footer);
  const widget = renderSurface("widget", snap, ctx, 120).map(stripTheme).join("\n");
  assert.match(widget, /\b3 calls\b/, widget);
});

// Known gap (outside B6): the dashboard summary shows neither the call count
// nor the calls of a run that has host calls but no agents/subgoals.
test(
  "B6 parallel calls: dashboard shows the real call count",
  { todo: "dashboard does not surface host calls (follow-up)" },
  () => {
    const { snap, ctx } = scenario("parallel-calls");
    const dash = renderSurface("dashboard", snap, ctx, 120).map(stripTheme).join("\n");
    assert.match(dash, /\b3 calls\b/, dash);
  },
);
