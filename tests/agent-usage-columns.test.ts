/**
 * Goal 41 — B4: agent tokens/cost columns reflect known usage.
 * running, no usage → "…" · usage known → value · finished, no usage → "—"
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ForgeryActivityStore } from "../src/activity/store.js";
import { agentUsageCells } from "../src/ui/format.js";
import { renderSurface, scenario, stripTheme } from "./helpers/uiGolden.js";

const USAGE = { input: 1000, output: 500, cost: 0.25 };
const CASES = [
  { status: "running", usage: undefined, tokens: "…", cost: "…" },
  { status: "running", usage: USAGE, tokens: "1.5k", cost: "$0.25" },
  { status: "completed", usage: USAGE, tokens: "1.5k", cost: "$0.25" },
  { status: "completed", usage: undefined, tokens: "—", cost: "—" },
] as const;

for (const c of CASES) {
  const label = `${c.status}, ${c.usage ? "usage" : "no usage"}`;
  test(`B4 agentUsageCells: ${label}`, () => {
    assert.deepEqual(agentUsageCells({ status: c.status, usage: c.usage } as any), {
      tokens: c.tokens,
      cost: c.cost,
    });
  });

  for (const surface of ["dashboard", "widget"] as const) {
    test(`B4 ${surface} row shows tokens (${label})`, () => {
      const store = new ForgeryActivityStore();
      store.start("run-1", { name: "demo" });
      store.addAgent({
        id: "a1", name: "worker", task: "t", status: c.status, runId: "run-1",
        startedAt: 0, updatedAt: 0, usage: c.usage, current: "step",
      } as any);
      const { ctx } = scenario("idle");
      const row = renderSurface(surface, store.snapshot(), ctx, 120)
        .map(stripTheme)
        .find((l) => l.includes("worker"));
      assert.ok(row, "agent row rendered");
      assert.ok(row!.includes(c.tokens), `${surface}: ${row}`);
      if (surface === "dashboard") assert.ok(row!.includes(c.cost), `cost: ${row}`);
    });
  }
}
