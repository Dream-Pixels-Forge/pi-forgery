/**
 * Regression tests for the v0.4.1 code-review findings (#1–#6).
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { HostCallRegistry, runForgery, runProgram, validateArgs, type HostExecCtx } from "../src/exec/runtime.js";
import { ForgeryActivityStore } from "../src/activity/store.js";
import { AgentRunner, appendCapped } from "../src/agents/runner.js";
import { EnhancedAgentRunner } from "../src/agents/enhanced-runner.js";

const TEST_ROOT = mkdtempSync(join(tmpdir(), "forgery-review-tests-"));
test.after(() => rmSync(TEST_ROOT, { recursive: true, force: true }));

// #1 — call ids must be unique across namespaces within one run.
test("#1 host calls in different namespaces get distinct ids and finish correctly", async () => {
  const reg = new HostCallRegistry();
  let releaseSlow!: () => void;
  reg.register({
    ref: "pi.slow",
    schema: { type: "object", properties: {} } as any,
    kind: "tool",
    execute: () => new Promise((r) => (releaseSlow = () => r({ value: "slow" }))),
  });
  reg.register({
    ref: "agents.fast",
    schema: { type: "object", properties: {} } as any,
    kind: "agent",
    execute: async () => ({ value: "fast" }),
  });
  const store = new ForgeryActivityStore();
  const ctx: HostExecCtx = { runId: "r1", activity: store, cwd: "." };
  const code = `
    const slow = pi.slow({});
    await agents.fast({});
    __check();
    return [await slow];`;
  // Inject a checkpoint: after agents.fast finishes, pi.slow must still be running.
  let slowStillRunning: boolean | undefined;
  (globalThis as any).__check = () => {
    const run = store.get("r1")!;
    slowStillRunning = run.calls.find((c) => c.ref === "pi.slow")?.status === "running";
    releaseSlow();
  };
  try {
    const out = await runForgery(code, reg, store, ctx, new AbortController().signal);
    assert.equal(out.ok, true, out.error);
  } finally {
    delete (globalThis as any).__check;
  }
  const calls = store.get("r1")!.calls;
  assert.equal(new Set(calls.map((c) => c.id)).size, calls.length, "ids unique");
  assert.equal(slowStillRunning, true, "finishing agents.fast must not finish pi.slow");
});

// #2 — abort must interrupt a program stuck on an await.
test("#2 runProgram returns promptly when the signal aborts", async () => {
  const reg = new HostCallRegistry();
  const store = new ForgeryActivityStore();
  const ctx: HostExecCtx = { runId: "r2", activity: store, cwd: "." };
  const ac = new AbortController();
  setTimeout(() => ac.abort("timeout"), 20);
  const started = Date.now();
  const result = await runProgram("await new Promise(() => {}); return 1;", reg, ctx, ac.signal);
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /timeout|abort/);
  assert.ok(Date.now() - started < 1000);
});

test("#2 enhanced runner forwards its abort signal to the base runner", async () => {
  let seen: AbortSignal | undefined;
  const base = {
    run: async (_req: unknown, signal?: AbortSignal) => {
      seen = signal;
      return { id: "a", status: "stopped", text: "", error: "aborted", startedAt: 0, finishedAt: 0 };
    },
  } as unknown as AgentRunner;
  const ac = new AbortController();
  const enhanced = new EnhancedAgentRunner(base);
  await enhanced.runEnhanced({ task: "t", signal: ac.signal, maxRetries: 0 });
  assert.equal(seen, ac.signal);
});

// #3 — validation checks types, not only presence.
test("#3 validateArgs rejects wrong types", () => {
  const schema = Type.Object({ path: Type.String() });
  assert.equal(validateArgs(schema, { path: 42 }).ok, false);
  assert.equal(validateArgs(schema, { path: "a.txt" }).ok, true);
});

// #4 — stdout buffer is bounded, keeping the tail.
test("#4 appendCapped keeps the newest bytes within the cap", () => {
  const out = appendCapped("a".repeat(90), "\nlast-line\n", 50);
  assert.ok(out.length <= 50);
  assert.ok(out.endsWith("last-line\n"));
});

// #5 — a task beginning with "-" must not be parsed as a CLI flag.
test("#5 runner never passes a prompt starting with '-' as an argument", async () => {
  const binary = join(TEST_ROOT, "fake-pi.cjs");
  const argsPath = join(TEST_ROOT, "args.json");
  writeFileSync(
    binary,
    `#!/usr/bin/env node
require("node:fs").writeFileSync(${JSON.stringify(argsPath)}, JSON.stringify(process.argv.slice(2)));
console.log(JSON.stringify({type:"message_end",message:{role:"assistant",content:[{type:"text",text:"ok"}]}}));
`,
  );
  chmodSync(binary, 0o755);
  const runner = new AgentRunner({ piBinary: binary, maxConcurrent: 1 });
  await runner.run({ task: "--help me", cwd: TEST_ROOT });
  const args: string[] = JSON.parse(readFileSync(argsPath, "utf8"));
  const prompt = args[args.length - 1];
  assert.ok(!prompt.startsWith("-"), `prompt arg was ${JSON.stringify(prompt)}`);
  assert.match(prompt, /--help me/);
});

// #6 — the raw registry handle is not exposed to programs.
test("#6 programs cannot reach __host", async () => {
  const reg = new HostCallRegistry();
  const ctx: HostExecCtx = { runId: "r6", activity: new ForgeryActivityStore(), cwd: "." };
  const result = await runProgram("return typeof __host;", reg, ctx, new AbortController().signal);
  assert.equal(result.value, "undefined");
});
