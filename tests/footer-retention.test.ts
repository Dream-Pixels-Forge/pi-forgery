/**
 * pi-forgery — footer retention tests.
 *
 * Bug: after a run (and its subagents) finished, the run summary stayed in
 * the footer forever — both the custom footer's `run` segment and the
 * compact status mirrored into Pi's built-in footer via setStatus(). The
 * widget got a retention window in goal 57; the footer paths never did.
 *
 * Policy (same as the widget): show while running; keep a finished run for
 * `retainMs` (so "why did it stop" stays readable); then hide it.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { ForgeryFooter, type ForgeryFooterContext } from "../src/ui/footer.js";
import { ForgeryUiController } from "../src/ui/controller.js";
import { ForgeryActivityStore } from "../src/activity/store.js";
import { AgentRunner } from "../src/agents/runner.js";
import { createCostManager } from "../src/agents/cost-manager.js";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

/** A minimal Theme stub that just tags text with a marker. */
function stubTheme() {
  return {
    fg: (color: string, text: string) => `[${color}]${text}`,
    bg: (_color: string, text: string) => text,
    bold: (text: string) => `**${text}**`,
  } as unknown as import("@earendil-works/pi-coding-agent").Theme;
}

function stripTheme(s: string): string {
  return s.replace(/\[[a-z]+\]/g, "");
}

function footerCtx(): ForgeryFooterContext {
  return {
    gitBranch: () => null,
    contextUsage: () => null,
    modelId: () => "acme/model-x",
    effort: () => null,
    ciStatus: () => null,
    budgetStatus: () => null,
    cwd: () => "/tmp/project",
  };
}

/** A store with one finished run (name "demo") and one finished agent. */
function finishedStore(): ForgeryActivityStore {
  const store = new ForgeryActivityStore();
  store.start("run-1", { name: "demo" });
  store.addAgent({
    id: "a1",
    runId: "run-1",
    name: "coder",
    status: "completed",
    task: "demo task",
  } as never);
  store.finish("run-1", true);
  return store;
}

test("footer hides the finished-run segment after the retention window", () => {
  const store = finishedStore();
  // Clock 60s in the future: the run finished well past retainMs (30s).
  const clock = () => Date.now() + 60_000;
  const footer = new ForgeryFooter(
    () => stubTheme(),
    () => store.snapshot(),
    footerCtx(),
    true,
    clock,
    "auto",
    5,
    30_000,
  );
  const text = stripTheme(footer.render(200).join("\n"));
  assert.doesNotMatch(text, /demo/, `finished run should be gone: ${text}`);
  assert.doesNotMatch(text, /completed/, `run status should be gone: ${text}`);
});

test("footer keeps the finished-run segment within the retention window", () => {
  const store = finishedStore();
  const clock = () => Date.now(); // finished moments ago
  const footer = new ForgeryFooter(
    () => stubTheme(),
    () => store.snapshot(),
    footerCtx(),
    true,
    clock,
    "auto",
    5,
    30_000,
  );
  const text = stripTheme(footer.render(200).join("\n"));
  assert.match(text, /demo/, `recent finish should still show: ${text}`);
});

test("footer shows a running run regardless of retention", () => {
  const store = new ForgeryActivityStore();
  store.start("run-1", { name: "demo" });
  const clock = () => Date.now() + 60_000;
  const footer = new ForgeryFooter(
    () => stubTheme(),
    () => store.snapshot(),
    footerCtx(),
    true,
    clock,
    "auto",
    5,
    30_000,
  );
  const text = stripTheme(footer.render(200).join("\n"));
  assert.match(text, /demo/, `running run must show: ${text}`);
});

test("built-in footer mirror decays to idle after the retention window", async () => {
  const store = new ForgeryActivityStore();
  const runner = new AgentRunner({ piBinary: "pi", maxConcurrent: 1 });
  const controller = new ForgeryUiController(store, runner, createCostManager(store), [], {
    retainMs: 1000,
  });
  const statuses: Array<string | undefined> = [];
  const ui = {
    theme: stubTheme(),
    tui: { requestRender: () => {} },
    setFooter: () => {},
    setWidget: () => {},
    setStatus: (_key: string, text: string | undefined) => {
      statuses.push(text);
    },
    notify: () => {},
  };
  const ctx = {
    ui,
    cwd: "/tmp/project",
    get model() {
      return { id: "acme/model-x" };
    },
    getContextUsage: () => ({ tokens: 100, contextWindow: 10_000, percent: 1 }),
  } as unknown as ExtensionContext;

  controller.start(ctx);
  await new Promise((resolve) => queueMicrotask(resolve));
  await new Promise((resolve) => queueMicrotask(resolve));

  store.start("run-1", { name: "demo" });
  store.finish("run-1", true);
  // Let the debounced refresh mirror the completed-run summary.
  await new Promise((resolve) => setTimeout(resolve, 150));
  const afterFinish = statuses.at(-1);
  assert.ok(afterFinish && /demo/.test(afterFinish), `expected the run summary: ${afterFinish}`);

  // Past the 1s retention window the heartbeat must decay the mirror to idle.
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const last = statuses.at(-1);
  assert.equal(last, "forgery · idle", `mirror should decay to idle, got: ${last}`);
  controller.stop();
});
