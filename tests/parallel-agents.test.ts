/**
 * Regression tests for parallel specialist agents.
 *
 * `agents.runParallel` used to hand back the enhanced runner's own generated
 * id, which is not the id the base runner registered the child process under.
 * The tool then looked the agent up with `runner.get(result.id)`, got
 * `undefined`, and never copied the worker into the activity store — so the
 * widget showed no workers at all.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ForgeryActivityStore } from "../src/activity/store.js";
import type { AgentRunner, AgentRunRequest, AgentRunResult } from "../src/agents/runner.js";
import { makeRegistry } from "../src/exec/tool.js";
import type { HostExecCtx } from "../src/exec/runtime.js";
import { ForgeryWidget } from "../src/ui/widget.js";
import { stubTheme } from "./helpers/uiGolden.js";

const ROOT = process.cwd();
const LONG_TEXT = "A complete answer that is long enough to pass every quality gate. ".repeat(8);

/** A stand-in runner that behaves like the real one: it owns the ids and
 *  keeps the records it returns. */
function fakeRunner(overrides: { delayMs?: number; text?: string } = {}) {
  const agents = new Map<string, Record<string, unknown>>();
  let seq = 0;
  let active = 0;
  let peak = 0;
  const run = async (req: AgentRunRequest): Promise<AgentRunResult> => {
    const id = `worker-${++seq}`;
    active += 1;
    peak = Math.max(peak, active);
    if (overrides.delayMs) await new Promise((r) => setTimeout(r, overrides.delayMs));
    active -= 1;
    const now = Date.now();
    const text = overrides.text ?? LONG_TEXT;
    const result: AgentRunResult = {
      id,
      status: "completed",
      text,
      startedAt: now,
      finishedAt: now,
    };
    agents.set(id, {
      id,
      name: req.name ?? "agent",
      task: req.task,
      status: "completed",
      runId: req.runId,
      startedAt: now,
      updatedAt: now,
      text,
    });
    return result;
  };
  const runner = {
    run,
    get: (id: string) => agents.get(id),
    listForUi: () => [...agents.values()],
    subscribe: () => () => {},
    stop: () => undefined,
    retry: async () => undefined,
  } as unknown as AgentRunner;
  return { runner, peak: () => peak };
}

function registryWith(runner: AgentRunner, store: ForgeryActivityStore) {
  return makeRegistry(runner, store, undefined);
}

test("agents.runParallel registers every worker under the id it returns", async () => {
  const { runner } = fakeRunner();
  const store = new ForgeryActivityStore();
  store.start("run-1");
  const reg = registryWith(runner, store);
  const ctx: HostExecCtx = { runId: "run-1", activity: store, cwd: ROOT };

  const out = await reg.get("agents.runParallel")!.execute(
    {
      agents: [
        { ref: "agents.coder", task: "write code" },
        { ref: "agents.reviewer", task: "review code" },
        { ref: "agents.tester", task: "test code" },
      ],
    },
    ctx,
    new AbortController().signal,
  );

  const results = out.value as Array<{ id: string; status: string }>;
  assert.equal(results.length, 3);
  // Every returned id must resolve through the runner ...
  for (const result of results) assert.ok(runner.get(result.id), `runner knows ${result.id}`);
  // ... and every worker must be visible to the activity surfaces.
  const workers = store.agentsForRun("run-1");
  assert.equal(workers.length, 3, "all workers recorded");
  assert.deepEqual(
    workers.map((w) => w.id).sort(),
    results.map((r) => r.id).sort(),
    "stored workers are the returned workers",
  );
});

test("agents.runParallel runs the workers concurrently", async () => {
  const { runner, peak } = fakeRunner({ delayMs: 25 });
  const store = new ForgeryActivityStore();
  store.start("run-1");
  const reg = registryWith(runner, store);
  const ctx: HostExecCtx = { runId: "run-1", activity: store, cwd: ROOT };

  await reg.get("agents.runParallel")!.execute(
    {
      agents: [
        { ref: "agents.coder", task: "a" },
        { ref: "agents.reviewer", task: "b" },
        { ref: "agents.planner", task: "c" },
      ],
    },
    ctx,
    new AbortController().signal,
  );

  assert.equal(peak(), 3, "all three agents overlapped");
});

test("a specialist agent records its worker under the returned id", async () => {
  const { runner } = fakeRunner();
  const store = new ForgeryActivityStore();
  store.start("run-1");
  const reg = registryWith(runner, store);
  const ctx: HostExecCtx = { runId: "run-1", activity: store, cwd: ROOT };

  const out = await reg.get("agents.coder")!.execute(
    { task: "write code" },
    ctx,
    new AbortController().signal,
  );

  const id = (out.value as { id: string }).id;
  assert.ok(runner.get(id), "runner knows the returned id");
  assert.equal(store.agentsForRun("run-1").length, 1);
  assert.equal(store.agentsForRun("run-1")[0].id, id);
});

test("an agent that fails its quality gates still returns a resolvable id", async () => {
  // "too short" fails nonEmptyGate, so runEnhanced exhausts its retries and
  // takes the `failed` return path — that path used to hand back a random id.
  const { runner } = fakeRunner({ text: "nope" });
  const store = new ForgeryActivityStore();
  store.start("run-1");
  const reg = registryWith(runner, store);
  const ctx: HostExecCtx = { runId: "run-1", activity: store, cwd: ROOT };

  const out = await reg.get("agents.coder")!.execute(
    { task: "write code", maxRetries: 0 },
    ctx,
    new AbortController().signal,
  );

  const value = out.value as { id: string; status: string; qualityGateFailures?: string[] };
  assert.equal(value.status, "failed");
  assert.ok(runner.get(value.id), "runner knows the failed attempt's id");
  assert.equal(store.agentsForRun("run-1").length, 1);
  assert.equal(store.agentsForRun("run-1")[0].id, value.id);
});

test("the finished-run card shows the agent summary row", () => {
  const store = new ForgeryActivityStore();
  store.start("run-1", { name: "demo" });
  store.addAgent({
    id: "a1",
    name: "coder",
    task: "t",
    status: "completed",
    runId: "run-1",
    startedAt: Date.now() - 500,
    updatedAt: Date.now(),
  } as never);
  store.finish("run-1", true);

  const widget = new ForgeryWidget(
    () => stubTheme(),
    () => store.snapshot(),
    8,
    { retainMs: 30_000 },
    { activity: () => undefined, release: () => {}, requestRender: () => {} },
    false,
    () => Date.now(),
  );
  const out = widget.render(80).join("\n").replace(/\x1b\[[0-9;]*m/g, "");

  assert.match(out, /1 agent/, out);
  assert.match(out, /demo/, out);
  assert.match(out, /subgoals/, out);
});

test("the widget header says forgery workers, not the run name twice", () => {
  const store = new ForgeryActivityStore();
  store.start("run-1"); // default run name is "forgery"
  store.addAgent({
    id: "a1",
    name: "coder",
    task: "t",
    status: "running",
    runId: "run-1",
    startedAt: Date.now(),
    updatedAt: Date.now(),
    current: "writing",
  } as never);

  const widget = new ForgeryWidget(
    () => stubTheme(),
    () => store.snapshot(),
    8,
    { retainMs: 30_000 },
    { activity: () => undefined, release: () => {}, requestRender: () => {} },
    false,
    () => Date.now(),
  );
  const header = widget.render(80)[0].replace(/\x1b\[[0-9;]*m/g, "");

  assert.doesNotMatch(header, /forgery\s+forgery/, header);
  assert.match(header, /forgery workers/, header);
});

test("a custom run name is still shown next to the brand", () => {
  const store = new ForgeryActivityStore();
  store.start("run-1", { name: "nightly audit" });
  store.addAgent({
    id: "a1",
    name: "coder",
    task: "t",
    status: "running",
    runId: "run-1",
    startedAt: Date.now(),
    updatedAt: Date.now(),
  } as never);

  const widget = new ForgeryWidget(
    () => stubTheme(),
    () => store.snapshot(),
    8,
    { retainMs: 30_000 },
    { activity: () => undefined, release: () => {}, requestRender: () => {} },
    false,
    () => Date.now(),
  );
  const header = widget.render(80)[0].replace(/\x1b\[[0-9;]*m/g, "");

  assert.match(header, /forgery\s+nightly audit/, header);
  assert.doesNotMatch(header, /forgery workers/, header);
});
