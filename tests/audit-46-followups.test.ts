/** Regression tests for the minor findings of the PR #46 audit. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { visibleWidth as vw } from "@earendil-works/pi-tui";
import forgery from "../index.js";
import { ForgeryActivityStore } from "../src/activity/store.js";
import { AgentRunner, type AgentRunResult } from "../src/agents/runner.js";
import { DevLoopRunner } from "../src/agents/dev-loop.js";
import { loadConfig } from "../src/config.js";
import { HostCallRegistry, runProgram, type HostExecCtx } from "../src/exec/runtime.js";
import { createForgeryExecTool, makeRegistry } from "../src/exec/tool.js";
import { ForgeryFooter } from "../src/ui/footer.js";
import { agentElapsed } from "../src/ui/format.js";
import { NOW, renderSurface, scenario, stripTheme } from "./helpers/uiGolden.js";

const ROOT = mkdtempSync(join(tmpdir(), "forgery-46-"));
test.after(() => rmSync(ROOT, { recursive: true, force: true }));

async function until(cond: () => boolean, what: string) {
  for (let i = 0; i < 500; i++) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`timed out waiting for: ${what}`);
}

/** Fake `pi`: logs its prompt, ignores SIGTERM and runs until killed. */
function hangingPi(name: string) {
  const binary = join(ROOT, `${name}.cjs`);
  const log = join(ROOT, `${name}.log`);
  writeFileSync(binary, `#!/usr/bin/env node
process.on("SIGTERM", () => {});
require("node:fs").appendFileSync(${JSON.stringify(log)}, process.argv.at(-1) + "\\n");
setInterval(() => {}, 1000);
`);
  chmodSync(binary, 0o755);
  return { binary, prompts: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []) };
}

// ── display ──────────────────────────────────────────────────────────────

test("a cost under one cent is shown in full in the dashboard table", () => {
  const { snap, ctx } = scenario("one-running-agent");
  snap.agents[0]!.usage = { input: 10, output: 10, cost: 0.0042 };
  for (const w of [60, 80, 120]) {
    const row = renderSurface("dashboard", snap, ctx, w).map(stripTheme).find((l) => l.includes("▌"))!;
    assert.match(row, /\$0\.0042 /, `at ${w}`);
  }
});

test("the footer keeps the active run, shortened, when it does not fit", () => {
  const { snap, ctx } = scenario("one-running-agent");
  snap.runs[0]!.name = "a-run-with-a-rather-long-name-that-cannot-fit";
  for (const w of [20, 40, 60]) {
    const lines = renderSurface("footer", snap, ctx, w).map(stripTheme);
    assert.match(lines.join("\n"), /a-run-/, `at ${w}`);
    assert.ok(lines.every((l) => vw(l) <= w));
  }
});

test("a queued agent has no elapsed time yet", () => {
  assert.equal(agentElapsed({ status: "queued", startedAt: NOW - 5000 }, NOW), undefined);
  assert.equal(agentElapsed({ status: "running", startedAt: NOW - 5000 }, NOW), 5000);
});

test("a one-line footer also keeps the active run", () => {
  const { snap, ctx } = scenario("one-running-agent");
  const theme = { fg: (_c: string, t: string) => t, bold: (t: string) => t } as never;
  const footer = new ForgeryFooter(() => theme, () => snap, ctx, false, () => NOW, 1);
  for (const w of [30, 40, 60]) {
    const lines = footer.render(w);
    assert.equal(lines.length, 1);
    assert.ok(vw(lines[0]!) <= w);
    assert.ok(lines[0]!.includes(snap.runs[0]!.name.slice(0, 4)), `${w}: ${lines[0]}`);
  }
});

// ── config ───────────────────────────────────────────────────────────────

test("a project can set a value back to the default, and invalid values keep the global one", () => {
  const home = join(ROOT, "home"), cwd = join(ROOT, "proj");
  mkdirSync(join(home, ".pi", "agent"), { recursive: true });
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  writeFileSync(join(home, ".pi", "agent", "forgery.json"), JSON.stringify({
    agents: { maxConcurrent: 2, timeoutMs: 90_000 }, guardrails: { writePolicy: "block", bashPolicy: "confirm" }, ui: { footer: false },
  }));
  writeFileSync(join(cwd, ".pi", "forgery.json"), JSON.stringify({
    agents: { maxConcurrent: 4, timeoutMs: "soon" }, guardrails: { writePolicy: "off", bashPolicy: "block" }, ui: { footer: true },
  }));
  const cfg = loadConfig(cwd, { home });
  assert.deepEqual(
    [cfg.agents.maxConcurrent, cfg.agents.timeoutMs, cfg.ui.footer],
    [4, 90_000, true],
  );
  // A project (e.g. a cloned repo) may tighten the user's guardrails, never loosen them.
  assert.deepEqual(cfg.guardrails, { writePolicy: "block", bashPolicy: "block" });
});

test("session start applies agents.maxConcurrent from the config", async () => {
  const cwd = join(ROOT, "session");
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  writeFileSync(join(cwd, ".pi", "forgery.json"), JSON.stringify({ agents: { maxConcurrent: 7 } }));
  const handlers: Record<string, (e: unknown, ctx: unknown) => Promise<void>> = {};
  let command: { handler: (args: string, ctx: unknown) => Promise<void> } | undefined;
  forgery({
    registerTool() {}, registerShortcut() {},
    registerCommand: (_n: string, c: typeof command) => { command = c; },
    on: (name: string, fn: (typeof handlers)[string]) => { handlers[name] = fn; },
  } as never);
  const notes: string[] = [];
  const theme = { fg: (_c: string, t: string) => t, bg: (_c: string, t: string) => t, bold: (t: string) => t };
  const ctx = { cwd, ui: { theme, notify: (m: string) => notes.push(m), setWidget() {}, setFooter() {}, setStatus() {} } };
  await handlers.session_start!({}, ctx);
  await handlers.session_shutdown!({}, ctx);
  await command!.handler("settings", ctx);
  assert.match(notes.at(-1)!, /concurrency: 7/);
});

// ── runner ───────────────────────────────────────────────────────────────

test("retry sends the full original task", async () => {
  const { binary, prompts } = hangingPi("retry");
  const runner = new AgentRunner({ piBinary: binary });
  const task = "x".repeat(500);
  const first = runner.run({ task });
  await until(() => prompts().length === 1, "first spawn");
  const id = runner.listForUi()[0]!.id;
  runner.stop(id);
  await first;
  const again = runner.retry(id);
  await until(() => prompts().filter(Boolean).length === 2, "retry spawn");
  runner.stop(runner.listForUi()[0]!.id);
  await again;
  assert.equal(prompts()[1], task);
});

test("an agent whose process cannot be spawned fails instead of running forever", async () => {
  const runner = new AgentRunner({ piBinary: "pi", maxConcurrent: 1 });
  const res = await runner.run({ task: "bad\0task" });
  assert.equal(res.status, "failed");
  assert.equal(runner.get(res.id)!.status, "failed");
  assert.ok(res.error);
});

test("an aborted waiter leaves the queue, so its slot is not lost", async () => {
  const { binary, prompts } = hangingPi("waiter");
  const runner = new AgentRunner({ piBinary: binary, maxConcurrent: 1 });
  const first = runner.run({ task: "one" });
  await until(() => prompts().includes("one"), "first agent");
  const abort = new AbortController();
  const dropped = runner.run({ task: "dropped" }, abort.signal);
  abort.abort();
  assert.equal((await dropped).status, "stopped");
  const third = runner.run({ task: "three" });
  runner.stop(runner.listForUi().at(-1)!.id);
  await first;
  await until(() => prompts().includes("three"), "third agent gets the slot");
  runner.stop(runner.listForUi()[0]!.id);
  await third;
});

test("an agent is marked exiting after a stop or timeout until its process ends", async () => {
  const { binary, prompts } = hangingPi("exiting");
  const runner = new AgentRunner({ piBinary: binary });
  const stoppedRun = runner.run({ task: "s" });
  await until(() => prompts().includes("s"), "spawn");
  const stopped = runner.listForUi()[0]!;
  runner.stop(stopped.id);
  assert.equal(stopped.exiting, true);
  await stoppedRun;
  assert.equal(stopped.exiting, undefined);

  const timedRun = runner.run({ task: "t", timeoutMs: 300 });
  const timed = runner.listForUi()[0]!;
  let sawExiting = false;
  runner.subscribe(() => { if (timed.status === "timed_out" && timed.exiting) sawExiting = true; });
  assert.equal((await timedRun).status, "timed_out");
  assert.ok(sawExiting);
  assert.equal(timed.exiting, undefined);
});

// ── abort ────────────────────────────────────────────────────────────────

test("every agent host call forwards the abort signal", async () => {
  const seen: Array<AbortSignal | undefined> = [];
  const result = { id: "a", status: "stopped", text: "", error: "aborted", startedAt: 0, finishedAt: 0 } as AgentRunResult;
  const base = {
    run: async (_r: unknown, s?: AbortSignal) => { seen.push(s); return result; },
    get: () => undefined, listForUi: () => [], subscribe: () => () => {},
  } as unknown as AgentRunner;
  const store = new ForgeryActivityStore();
  store.start("r");
  const reg = makeRegistry(base, store, undefined);
  const { signal } = new AbortController();
  const hctx: HostExecCtx = { runId: "r", activity: store, cwd: ROOT };
  const single = reg.list().filter((r) =>
    /^agents\.(run|runEnhanced|coder|researcher|reviewer|planner|tester|documenter|debugger|architect|security|design|git|sniper|teammate)$/.test(r) ||
    /^devloop\./.test(r));
  assert.ok(single.length >= 21, single.join());
  for (const ref of single) {
    seen.length = 0;
    await reg.get(ref)!.execute({ task: "x", maxLoopIterations: 1, maxPhaseRetries: 1 }, hctx, signal);
    assert.ok(seen.length > 0, `${ref} spawned an agent`);
    assert.ok(seen.every((s) => s === signal), `${ref} forwards the signal`);
  }
});

test("every devloop phase forwards the abort signal", async () => {
  const seen = new Map<string, AbortSignal | undefined>();
  const store = new ForgeryActivityStore();
  store.start("r");
  const text = "A complete answer that is long enough to pass every quality gate. ".repeat(8);
  const base = {
    run: async (r: { name?: string }, s?: AbortSignal) => {
      seen.set(r.name ?? "", s);
      return { id: "a", status: "completed", text, startedAt: 0, finishedAt: 1 };
    },
    get: () => undefined, listForUi: () => [], subscribe: () => () => {},
  } as unknown as AgentRunner;
  const { signal } = new AbortController();
  await new DevLoopRunner(base, store, ROOT, "r").run("x", { signal, maxLoopIterations: 1, maxPhaseRetries: 1 });
  const names = [...seen.keys()];
  assert.ok(names.some((n) => n.startsWith("reviewer")), names.join());
  assert.ok(names.some((n) => n.startsWith("learning")), names.join());
  for (const [name, s] of seen) assert.equal(s, signal, name);
});

test("forgery_exec reports why it stopped: deadline or an already aborted host signal", async () => {
  const store = new ForgeryActivityStore();
  const tool = createForgeryExecTool(store, new AgentRunner());
  const ctx = { cwd: ".", ui: { setStatus() {} } } as never;
  const run = (id: string, signal: AbortSignal, timeoutMs?: number) =>
    tool.execute(id, { code: "await new Promise(() => {});", timeoutMs } as never, signal, undefined, ctx);
  assert.equal((await run("late", new AbortController().signal, 30)).details?.error, "timeout");
  assert.equal((await run("pre", AbortSignal.abort())).details?.error, "aborted");
});

test("a host call nobody awaits after an abort does not crash the host", async () => {
  const registry = new HostCallRegistry();
  registry.register({
    ref: "agents.fail", kind: "agent", schema: { type: "object", properties: {} } as never,
    execute: async (_a, _c, signal) => {
      await new Promise((r) => signal.addEventListener("abort", r, { once: true }));
      return { error: "stopped" };
    },
  });
  const unhandled: unknown[] = [];
  const previous = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", (e) => unhandled.push(e));
  try {
    const abort = new AbortController();
    const store = new ForgeryActivityStore();
    store.start("r");
    setTimeout(() => abort.abort("aborted"), 10);
    const out = await runProgram(
      "const a = agents.fail({}); const b = agents.fail({}); await a; await b;",
      registry, { runId: "r", activity: store, cwd: "." }, abort.signal,
    );
    assert.equal(out.ok, false);
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(unhandled, []);
  } finally {
    process.removeAllListeners("unhandledRejection");
    for (const l of previous) process.on("unhandledRejection", l);
  }
});

test("an invalid host call is recorded on the run even when nobody awaits it", async () => {
  const registry = new HostCallRegistry();
  registry.register({
    ref: "pi.write", kind: "tool", execute: async () => ({ value: 1 }),
    schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } as never,
  });
  const store = new ForgeryActivityStore();
  store.start("r");
  await runProgram("pi.write({}); return 1;", registry, { runId: "r", activity: store, cwd: "." }, new AbortController().signal);
  const [call] = store.get("r")!.calls;
  assert.equal(call?.status, "failed");
  assert.match(call?.error ?? "", /missing required field "path"/);
});

test("the bash guardrail covers pi.exec and the documented destructive commands", async () => {
  const cwd = join(ROOT, "guard");
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  const victim = join(cwd, "victim");
  const call = (ref: string, args: Record<string, unknown>) => {
    const store = new ForgeryActivityStore();
    return makeRegistry(new AgentRunner(), store, { cwd } as never)
      .get(ref)!.execute(args, { runId: "r", activity: store, cwd }, new AbortController().signal);
  };
  const policy = (bashPolicy: string) =>
    writeFileSync(join(cwd, ".pi", "forgery.json"), JSON.stringify({ guardrails: { bashPolicy } }));
  writeFileSync(victim, "x");

  policy("block");
  for (const args of [
    { command: "rm", args: ["-rf", victim] }, { command: "/bin/rm", args: [victim] },
    { command: "sh", args: ["-c", `rm ${victim}`] },
  ]) assert.match((await call("pi.exec", args)).error ?? "", /blocked by guardrails/);
  assert.ok(existsSync(victim));
  // `false &&` keeps these harmless should the guard ever miss one.
  for (const command of ["git push --force", "git push -f origin x", "git push -uf origin x", "git -C . push --force-with-lease", "git push origin +main", "mkfs.ext4 /x", "echo x > /etc/y", "echo x >> /usr/y"])
    assert.match((await call("pi.bash", { command: `false && ${command}` })).error ?? "", /blocked by guardrails/, command);
  for (const command of ["echo ok 2>/dev/null", "echo ok > /dev/null", "echo git push origin my-feature", "echo git push --follow-tags", "echo git push && echo -f", "echo git commit -m 'push fix'; echo -f", "echo git stash push -f x"])
    assert.equal((await call("pi.bash", { command })).error, undefined, command);

  policy("confirm");
  assert.match((await call("pi.exec", { command: "rm", args: [victim] })).error ?? "", /requires confirmation/);
  assert.equal((await call("pi.exec", { command: "rm", args: [victim], confirm: true })).error, undefined);
  assert.ok(!existsSync(victim));
});

test("the full task is kept only while the agent can still be retried", async () => {
  const binary = join(ROOT, "ok.cjs");
  writeFileSync(binary, `#!/usr/bin/env node
console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", content: "done" } }));
`);
  chmodSync(binary, 0o755);
  const runner = new AgentRunner({ piBinary: binary });
  assert.equal((await runner.run({ task: "t" })).status, "completed");
  await runner.run({ task: "bad\0task" });
  const tasks = (runner as unknown as { tasks: Map<string, string> }).tasks;
  assert.deepEqual([...tasks.values()], ["bad\0task"]);
});
