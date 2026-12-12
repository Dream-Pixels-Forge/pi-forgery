/**
 * Goal 41 — C1 (abort feedback) and C3 (budget visibility in the footer).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { visibleWidth as vw } from "@earendil-works/pi-tui";
import { ForgeryActivityStore } from "../src/activity/store.js";
import { createCostManager } from "../src/agents/cost-manager.js";
import { ForgeryFooter, type ForgeryFooterContext } from "../src/ui/footer.js";
import { formatStatusSummary, summarizeStatus } from "../src/ui/format.js";
import { HostCallRegistry, runForgery, type HostExecCtx } from "../src/exec/runtime.js";
import { NOW, renderSurface, scenario, stripTheme, stubTheme } from "./helpers/uiGolden.js";

function abortedStore(reason: string, agentStatuses: string[]) {
  const store = new ForgeryActivityStore();
  store.start("run-1", { name: "demo" });
  agentStatuses.forEach((status, i) =>
    store.addAgent({
      id: `a${i}`, name: `a${i}`, task: "t", status: status as any, runId: "run-1",
      startedAt: NOW, updatedAt: NOW,
    } as any),
  );
  store.finish("run-1", false, reason);
  return store;
}

const summaryText = (store: ForgeryActivityStore) =>
  formatStatusSummary(summarizeStatus(store.snapshot(), () => NOW));

test("C1 aborted run with killed agents: stopped, reason, count", () => {
  const text = summaryText(abortedStore("timeout", ["stopped", "stopped", "completed"]));
  assert.match(text, /stopped: timeout/);
  assert.match(text, /2 agents killed/);
});

test("C1 aborted run whose agents are still exiting: stopping…", () => {
  const text = summaryText(abortedStore("aborted", ["running", "stopped"]));
  assert.match(text, /stopping…/);
  assert.match(text, /1 agent exiting/);
  assert.doesNotMatch(text, /killed/);
});

test("C1 budget-exceeded abort surfaces its reason", () => {
  assert.match(summaryText(abortedStore("budget exceeded", [])), /stopped: budget exceeded/);
});

test("C1 an ordinary failure is not reported as a stop", () => {
  const text = summaryText(abortedStore("exit 1", ["failed"]));
  assert.doesNotMatch(text, /stopp/);
  assert.match(text, /failed/);
});

test("C1 runForgery records the abort reason on the run", async () => {
  const store = new ForgeryActivityStore();
  const ctx: HostExecCtx = { runId: "r", activity: store, cwd: "." };
  const ac = new AbortController();
  setTimeout(() => ac.abort("timeout"), 10);
  await runForgery("await new Promise(() => {});", new HostCallRegistry(), store, ctx, ac.signal);
  assert.equal(store.get("r")!.error, "timeout");
});

function footerFor(store: ForgeryActivityStore, budget: ForgeryFooterContext["budgetStatus"] = () => null) {
  const { ctx } = scenario("idle");
  return new ForgeryFooter(() => stubTheme(), () => store.snapshot(), { ...ctx, budgetStatus: budget }, true, () => NOW);
}

for (const width of [40, 80, 120]) {
  test(`C1 footer shows the stop state and fits the width @ ${width}`, () => {
    const lines = footerFor(abortedStore("timeout", ["stopped", "stopped"])).render(width);
    for (const l of lines) assert.ok(vw(l) <= width, JSON.stringify(l));
    if (width >= 80) assert.match(lines.map(stripTheme).join("\n"), /stopped: timeout/);
  });
}

test("C1 narrow footer keeps higher-priority segments over lower ones", () => {
  // Over-budget alert (priority 0) and the stop state (priority 1) must
  // both survive before cwd/branch/model (priority 2–3) at a narrow width.
  const footer = footerFor(abortedStore("budget exceeded", ["stopped"]), budget(1.2, 1));
  const text = stripTheme(footer.render(90).join("\n"));
  assert.match(text, /\$1\.20 \/ \$1\.00/);
  assert.match(text, /stopped: budget exceeded/);
});

test("C1 widget shows the stop state for a just-aborted run", () => {
  const store = abortedStore("timeout", ["stopped", "stopped"]);
  const { ctx } = scenario("idle");
  const text = renderSurface("widget", store.snapshot(), ctx, 120).map(stripTheme).join("\n");
  assert.match(text, /stopped: timeout/);
});

test("C1 widget finished card shows the run's wall time, not a timestamp", () => {
  const store = abortedStore("timeout", []);
  const { ctx } = scenario("idle");
  const text = renderSurface("widget", store.snapshot(), ctx, 120).map(stripTheme).join("\n");
  assert.doesNotMatch(text, /\d{4,}h/, text);
  assert.match(text, /<1s/);
});

function runningStore() {
  const store = new ForgeryActivityStore();
  store.start("run-1", { name: "demo" });
  return store;
}
const budget = (spent: number, max: number) => () => ({
  pctUsed: max > 0 ? (spent / max) * 100 : 0,
  overSoft: max > 0 && spent / max >= 0.8,
  overHard: max > 0 && spent >= max,
  spent,
  max,
});

test("C3 footer shows $spent / $budget, dim below the warning threshold", () => {
  const line = footerFor(runningStore(), budget(0.5, 1)).render(120).join("\n");
  assert.match(stripTheme(line), /\$0\.50 \/ \$1\.00/);
  assert.match(line, /\x1b\[90m[^\x1b]*\$0\.50 \/ \$1\.00/);
});

test("C3 footer budget is a warning at ≥80 %", () => {
  const line = footerFor(runningStore(), budget(0.85, 1)).render(120).join("\n");
  assert.match(line, /\x1b\[33m[^\x1b]*\$0\.85 \/ \$1\.00/);
});

test("C3 footer budget is an error at ≥100 %", () => {
  const line = footerFor(runningStore(), budget(1.2, 1)).render(120).join("\n");
  assert.match(line, /\x1b\[31m[^\x1b]*\$1\.20 \/ \$1\.00/);
});

test("C3 no budget set: no budget segment", () => {
  const line = stripTheme(footerFor(runningStore(), budget(0, 0)).render(120).join("\n"));
  assert.doesNotMatch(line, /\/ \$/);
});

test("C3 cost manager reports spent and max for a budgeted run", () => {
  const cm = createCostManager();
  cm.setBudget("r", { maxCostPerRun: 2 });
  const bs = cm.budgetStatus("r");
  assert.equal(bs.max, 2);
  assert.equal(bs.spent, 0);
});
