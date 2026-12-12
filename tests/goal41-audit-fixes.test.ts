/**
 * Regression tests for the goal 41 audit findings (PR #44).
 * Each test failed on f87d04e.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { visibleWidth as vw } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { ForgeryActivityStore } from "../src/activity/store.js";
import { AgentRunner, type AgentRunResult } from "../src/agents/runner.js";
import { createCostManager } from "../src/agents/cost-manager.js";
import { DevLoopRunner } from "../src/agents/dev-loop.js";
import { EnhancedAgentRunner } from "../src/agents/enhanced-runner.js";
import { loadConfig } from "../src/config.js";
import { HostCallRegistry, runForgery, runProgram, type HostExecCtx } from "../src/exec/runtime.js";
import { makeRegistry } from "../src/exec/tool.js";
import { ForgeryUiController } from "../src/ui/controller.js";
import { ForgeryDashboard } from "../src/ui/dashboard.js";
import { agentUsageCells, box, formatStatusSummary, summarizeStatus } from "../src/ui/format.js";
import { NOW, renderSurface, scenario, SCENARIOS, stripTheme, stubTheme } from "./helpers/uiGolden.js";

const ROOT = mkdtempSync(join(tmpdir(), "forgery-goal41-"));
test.after(() => rmSync(ROOT, { recursive: true, force: true }));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const { ctx } = scenario("idle");
const anyObject = { type: "object", properties: {} } as never;

type AgentSpec = Record<string, unknown> & { status: string };
function storeWith(agents: AgentSpec[]) {
  const store = new ForgeryActivityStore();
  store.start("r", { name: "demo" });
  agents.forEach((a, i) =>
    store.addAgent({ id: `a${i}`, name: `ag-${a.status}`, task: "t", runId: "r", startedAt: NOW, updatedAt: NOW, ...a } as any));
  return store;
}
const at = (store: ForgeryActivityStore) => ({ ...store.snapshot(), now: NOW });
function dashOf(store: ForgeryActivityStore, theme: Theme = stubTheme()) {
  return new ForgeryDashboard({ requestRender() {} } as never, theme, {} as never, {
    snapshot: () => at(store), done() {}, hostCalls: [],
    agentConfig: { maxConcurrent: 4, piBinary: "pi" }, runner: { stop() {}, retry: async () => {} } as never,
  });
}
const text = (lines: string[]) => lines.map(stripTheme).join("\n");
const dashText = (store: ForgeryActivityStore, w = 100) => text(dashOf(store).render(w));

// ── display ──────────────────────────────────────────────────────────────

/** Theme that fails as soon as colour is applied around already coloured text. */
function strictTheme(): Theme {
  return {
    fg: (c: string, t: string) => {
      assert.ok(!/\x1b\[3/.test(t), `nested colour: ${c} around ${JSON.stringify(t)}`);
      return `\x1b[31m${t}\x1b[39m`;
    },
    bg: (_c: string, t: string) => t,
    bold: (t: string) => `\x1b[1m${t}\x1b[22m`,
  } as unknown as Theme;
}

test("A3 no surface nests one colour inside another", () => {
  const all = ["running", "queued", "completed", "failed", "stopped", "timed_out", "unavailable"];
  const several = storeWith(all.map((status) => ({ status, error: "boom" })));
  several.start("r2", { name: "second" });
  const done = storeWith([{ status: "completed" }]);
  const aborted = storeWith([{ status: "stopped" }]);
  aborted.finish("r", false, "timeout");
  const snaps = [...SCENARIOS.map((s) => scenario(s).snap), at(several), at(done), aborted.snapshot()];
  for (const snap of snaps)
    for (const surface of ["dashboard", "widget", "footer"] as const)
      for (const w of [39, 40, 60, 80, 120]) renderSurface(surface, snap, ctx, w, { theme: strictTheme() });
});

test("A5 the column set follows the width: <60 none, <90 no turns/calls, else all", () => {
  const store = storeWith([{ status: "running" }]);
  const header = (w: number) => dashText(store, w).split("\n").find((l) => /\bname\b/.test(l))!;
  for (const c of ["turns", "calls", "tokens", "cost"]) assert.doesNotMatch(header(59), new RegExp(c));
  for (const w of [60, 89]) {
    assert.doesNotMatch(header(w), /turns|calls/);
    assert.match(header(w), /tokens +cost +time/);
  }
  assert.match(header(90), /turns calls tokens +cost +time/);
});

test("elapsed times of ten minutes and more are never cut", () => {
  const store = storeWith([{ status: "running", startedAt: NOW - 754_000 }]);
  for (const w of [40, 60, 80, 120]) assert.match(dashText(store, w), /12m34s/, `@${w}`);
  const calls = new ForgeryActivityStore();
  calls.start("r", { name: "demo" });
  calls.beginCall("r", "c1", "pi.bash", { command: "x" }).startedAt = NOW - 754_000;
  for (const w of [40, 80]) assert.match(dashText(calls, w), /12m34s/, `call @${w}`);
});

test("A7 the inspector uses the same spinner frame everywhere", () => {
  const dash = dashOf(storeWith([{ status: "running", recentCalls: [{ tool: "grep", status: "running" }] }]));
  dash.handleInput("\r");
  const frames = new Set(text(dash.render(80)).match(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g));
  assert.equal(frames.size, 1, [...frames].join(" "));
});

test("frame survives line breaks in host text", () => {
  const store = storeWith([{ status: "running", name: "two\nlines" }]);
  store.event("r", { message: "one\nline two", level: "error" });
  for (const l of dashOf(store).render(60)) {
    assert.doesNotMatch(l, /\n/);
    assert.equal(vw(l), 60);
  }
});

// ── accuracy ─────────────────────────────────────────────────────────────

test("B2 an active run shows the same tokens and cost in dashboard and footer", () => {
  const store = storeWith([]);
  const cm = createCostManager(store);
  cm.recordAgentCost({
    agentId: "a", agentName: "a", template: "general", model: "m", runId: "r",
    breakdown: cm.calculateCost("m", 1000, 500, 0, 0, 0.25),
  } as any);
  assert.match(text(renderSurface("footer", at(store), ctx, 200)), /1\.5k tok · \$0\.25/);
  assert.match(dashText(store), /1\.5k tok · \$0\.25/);
});

test("B2 a focused finished run shows its own totals, not the active run's", () => {
  const store = storeWith([{ status: "completed", usage: { input: 1000, output: 0, cost: 0.1 } }]);
  store.finish("r", true);
  store.start("r2", { name: "second" });
  store.get("r2")!.metrics = { tokens: 99_000, cost: 9.5, toolCalls: 1 };
  const dash = dashOf(store);
  dash.handleInput("\u001b[C");
  const out = text(dash.render(100));
  assert.match(out, /1k tok · \$0\.10/);
  assert.doesNotMatch(out, /99k/);
});

test("B4 a known cost of zero is shown as a value", () => {
  assert.equal(agentUsageCells({ status: "completed", usage: { input: 1, output: 1, cost: 0 } }).cost, "$0.00");
});

test("enhanced agents belong to the run that spawned them", async () => {
  let runId: string | undefined;
  const base = { run: async (req: { runId?: string }) => { runId = req.runId; return stopped(); } } as never;
  await new EnhancedAgentRunner(base).runEnhanced({ task: "t", parentRunId: "r", maxRetries: 0 });
  assert.equal(runId, "r");
});

// ── UX ───────────────────────────────────────────────────────────────────

test("C2 a failed child lifts its whole branch to the top", () => {
  const store = storeWith([
    { status: "running", id: "p", name: "parent" },
    { status: "failed", id: "k2", name: "kid-bad", parentId: "p", error: "boom" },
    { status: "completed", id: "k1", name: "kid-ok", parentId: "p" },
    { status: "running", id: "q", name: "other" },
  ]);
  const order = [...dashText(store).matchAll(/\b(other|parent|kid-ok|kid-bad)\b/g)].map((m) => m[1]);
  assert.deepEqual(order, ["parent", "kid-bad", "kid-ok", "other"]);
});

test("C2 unavailable agents count as failures and show their error", () => {
  const dash = dashOf(storeWith([{ status: "completed" }, { status: "unavailable", error: "pi binary not found" }]));
  const out = text(dash.render(100));
  assert.ok(out.indexOf("ag-unavailable") < out.indexOf("ag-completed"));
  assert.match(out, /↳ pi binary not found/);
  for (let i = 0; i < 3; i++) dash.handleInput("\t"); // all → active → completed → failed
  assert.match(text(dash.render(100)), /ag-unavailable/);
});

test("C4 the empty state says why it is empty", () => {
  const filtered = dashOf(storeWith([{ status: "running" }]));
  filtered.handleInput("\t");
  filtered.handleInput("\t"); // completed
  const out = text(filtered.render(80));
  assert.match(out, /No agents match the filter/);
  assert.doesNotMatch(out, /Waiting/);
  const finished = storeWith([]);
  finished.finish("r", true);
  assert.match(dashText(finished), /no calls were made/i);
  assert.doesNotMatch(dashText(finished), /Waiting/);
});

test("enter opens the agent highlighted under a text filter", () => {
  const dash = dashOf(storeWith([{ status: "failed" }, { status: "running" }, { status: "completed" }]));
  for (const k of ["/", "c", "o", "m", "p", "l", "\r", "\r"]) dash.handleInput(k);
  assert.match(text(dash.render(80)), /agent: ag-completed/);
});

test("the dashboard is mounted as exactly one overlay", () => {
  const controller = new ForgeryUiController(new ForgeryActivityStore(), new AgentRunner(), createCostManager(), []);
  let overlays = 0;
  let options: any;
  const tui = { showOverlay: () => { overlays++; }, requestRender() {} };
  controller.openDashboard({
    mode: "tui",
    ui: {
      custom: (factory: any, opts: any) => {
        options = opts;
        factory(tui, stubTheme(), {}, () => {});
        if (opts.overlay) tui.showOverlay(); // what Pi does with the returned component
        return Promise.resolve();
      },
    },
  } as never);
  assert.equal(overlays, 1);
  assert.equal(options.overlayOptions.width, "94%");
});

test("loading config writes nothing to the terminal", (t) => {
  const log = t.mock.method(console, "log", () => {});
  mkdtempSync(join(ROOT, "x"));
  loadConfig(ROOT, { home: ROOT });
  assert.equal(log.mock.callCount(), 0);
});

// ── agents and cancellation ──────────────────────────────────────────────

function fakePi(name: string, body: string): string {
  const file = join(ROOT, `${name}.cjs`);
  writeFileSync(file, `#!/usr/bin/env node\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
}
const OK = `console.log(JSON.stringify({type:"message_end",message:{role:"assistant",content:[{type:"text",text:"ok"}]}}))`;
const stopped = (): AgentRunResult => ({ id: "a", status: "stopped", text: "", error: "aborted", startedAt: 0, finishedAt: 0 });

test("agents run in parallel up to maxConcurrent, the rest wait in order", async () => {
  const runner = new AgentRunner({ piBinary: fakePi("slow", `setTimeout(() => ${OK}, 150)`), maxConcurrent: 2 });
  let peak = 0;
  const startOrder: string[] = [];
  runner.subscribe(() => {
    const running = runner.listForUi().filter((a) => a.status === "running");
    peak = Math.max(peak, running.length);
    for (const a of running.reverse()) if (!startOrder.includes(a.name)) startOrder.push(a.name);
  });
  const results = await Promise.all(["1", "2", "3", "4"].map((n) => runner.run({ task: n, name: n, cwd: ROOT })));
  assert.ok(results.every((r) => r.status === "completed"), JSON.stringify(results));
  assert.equal(peak, 2);
  assert.deepEqual(startOrder, ["1", "2", "3", "4"]);
});

test("a queued agent's elapsed time starts when it starts running", async () => {
  const runner = new AgentRunner({ piBinary: fakePi("slow2", `setTimeout(() => ${OK}, 300)`), maxConcurrent: 1 });
  const [first, second] = await Promise.all([1, 2].map((n) => runner.run({ task: `${n}`, cwd: ROOT })));
  assert.ok(second.startedAt >= first.finishedAt);
  assert.equal(runner.get(second.id)!.startedAt, second.startedAt);
});

test("C1 an aborted run shows stopping… until the process exits, then counts real kills", async () => {
  const binary = fakePi("stubborn", `process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);`);
  const runner = new AgentRunner({ piBinary: binary, maxConcurrent: 1 });
  const store = new ForgeryActivityStore();
  store.start("r", { name: "demo" });
  const ac = new AbortController();
  const runs = [1, 2].map((n) => runner.run({ task: `${n}`, runId: "r", cwd: ROOT }, ac.signal));
  await sleep(150); // let the first child install its SIGTERM handler
  ac.abort("aborted");
  store.finish("r", false, "aborted");
  const status = () => {
    for (const a of runner.listForUi()) store.agent(a.id) ? store.updateAgent(a.id, a) : store.addAgent(a);
    return formatStatusSummary(summarizeStatus(store.snapshot(), Date.now));
  };
  assert.match(status(), /stopping… \(1 agent exiting\)/);
  await Promise.all(runs);
  assert.match(status(), /stopped: aborted · 1 agent killed/);
});

test("importing a snapshot does not leave agents exiting forever", () => {
  const store = storeWith([{ status: "stopped", exiting: true }]);
  const restored = new ForgeryActivityStore();
  restored.importSnapshot(store.exportSnapshot());
  assert.ok(!restored.agents()[0].exiting);
});

test("host calls made after an abort are refused", async () => {
  const reg = new HostCallRegistry();
  let wrote = false;
  reg.register({ ref: "pi.write", schema: anyObject, kind: "tool", execute: async () => { wrote = true; return { value: 1 }; } });
  const store = new ForgeryActivityStore();
  const ac = new AbortController();
  setTimeout(() => ac.abort("aborted"), 10);
  await runForgery("await new Promise((r) => setTimeout(r, 50)); await pi.write({});", reg, store,
    { runId: "r", activity: store, cwd: "." }, ac.signal);
  await sleep(80);
  assert.equal(wrote, false);
  assert.equal(store.get("r")!.calls.length, 0);
});

test("a program is not started when the signal is already aborted", async () => {
  const hctx: HostExecCtx = { runId: "r", activity: new ForgeryActivityStore(), cwd: "." };
  (globalThis as any).__started = false;
  const out = await runProgram("globalThis.__started = true; throw new Error('late');", new HostCallRegistry(), hctx, AbortSignal.abort("timeout"));
  assert.deepEqual([out.ok, out.error, (globalThis as any).__started], [false, "timeout", false]);
  delete (globalThis as any).__started;
});

test("an aborted enhanced agent is stopped, not failed, and is not retried", async () => {
  let runs = 0;
  const base = { run: async () => { runs++; return stopped(); } } as never;
  for (const maxRetries of [0, 2]) {
    runs = 0;
    const r = await new EnhancedAgentRunner(base).runEnhanced({ task: "t", maxRetries });
    assert.deepEqual([r.status, r.error, runs], ["stopped", "aborted", 1]);
  }
});

test("runParallel, runPipeline and devloop forward the abort signal", async () => {
  const seen: Array<AbortSignal | undefined> = [];
  const base = {
    run: async (_r: unknown, s?: AbortSignal) => { seen.push(s); return stopped(); },
    get: () => undefined, listForUi: () => [], subscribe: () => () => {},
  } as unknown as AgentRunner;
  const store = new ForgeryActivityStore();
  store.start("r");
  const reg = makeRegistry(base, store, undefined);
  const { signal } = new AbortController();
  const hctx: HostExecCtx = { runId: "r", activity: store, cwd: ROOT };
  await reg.get("agents.runParallel")!.execute({ agents: [{ ref: "agents.coder", task: "x" }] }, hctx, signal);
  await reg.get("agents.runPipeline")!.execute({ steps: [{ ref: "agents.coder", task: "x" }] }, hctx, signal);
  const before = seen.length;
  assert.equal(before, 2);
  await new DevLoopRunner(base, store, ROOT, "r")
    .run("x", { signal, maxLoopIterations: 1, maxPhaseRetries: 0 }).catch(() => {});
  assert.ok(seen.length > before, "devloop spawned agents");
  assert.ok(seen.every((s) => s === signal));
});

test("an enhanced agent's tokens are counted once", async () => {
  const usage = { input: 1000, output: 500, cost: 0.25 };
  const text = "A complete answer that is long enough to pass every quality gate. ".repeat(8);
  const base = {
    run: async () => ({ id: "a", status: "completed", text, usage, startedAt: 0, finishedAt: 1 }),
    get: () => undefined, listForUi: () => [], subscribe: () => () => {},
  } as unknown as AgentRunner;
  for (const ref of ["agents.runEnhanced", "agents.coder"]) {
    const store = new ForgeryActivityStore();
    store.start("r");
    const reg = makeRegistry(base, store, undefined, createCostManager(store));
    await reg.get(ref)!.execute({ task: "x", maxRetries: 0 }, { runId: "r", activity: store, cwd: ROOT }, new AbortController().signal);
    assert.equal(store.get("r")!.metrics!.tokens, 1500, ref);
  }
});

test("a titled box has a top border as wide as its body", () => {
  const widths = new Set(box(["some body text"], "title").map(vw));
  assert.equal(widths.size, 1, [...widths].join(" "));
});
