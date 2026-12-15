/**
 * pi-forgery — UI controller tests (host-stubbed).
 *
 * The controller owns the footer/agent refresh wiring. These tests assert
 * that the footer reads *live* host state instead of a value captured at
 * mount time (the bug behind "the footer does not update in realtime").
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { ForgeryUiController } from "../src/ui/controller.js";
import { ForgeryWidget } from "../src/ui/widget.js";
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

interface FooterComponent {
  render(width: number): string[];
}

function stubUi() {
  const state: { footerFactory?: (...args: unknown[]) => FooterComponent } = {};
  const tui = { requestRender: () => {} };
  const ui = {
    theme: stubTheme(),
    tui,
    setFooter: (factory: unknown) => {
      state.footerFactory = factory as typeof state.footerFactory;
    },
    setWidget: () => {},
    setStatus: () => {},
    notify: () => {},
  };
  return { ui, state };
}

/** Wait for microtasks to flush (async mounting). */
async function flush(): Promise<void> {
  await new Promise((resolve) => queueMicrotask(resolve));
}

test("ForgeryUiController: footer reads host state live, not frozen at mount", async () => {
  const store = new ForgeryActivityStore();
  const runner = new AgentRunner({ piBinary: "pi", maxConcurrent: 1 });
  const controller = new ForgeryUiController(store, runner, createCostManager(store), []);
  const { ui, state } = stubUi();

  let percent = 10;
  let modelId = "acme/model-x";
  let thinkingLevel = "low";

  const ctx = {
    ui,
    cwd: "/tmp/project",
    get model() {
      return { id: modelId };
    },
    get thinkingLevel() {
      return thinkingLevel;
    },
    getContextUsage: () => ({ tokens: 1_000, contextWindow: 10_000, percent }),
  } as unknown as ExtensionContext;

  controller.start(ctx);
  await flush(); // wait for async mount
  const footer = state.footerFactory!(ui, stubTheme(), {});

  // At mount the footer shows the then-current values.
  // Context usage reader primes asynchronously, so first render shows "ctx —".
  const atMount = footer.render(200)[0];
  assert.match(atMount, /ctx —/);
  assert.match(atMount, /acme\/model-x/);
  assert.match(atMount, /●○○/);

  // Host state changes afterwards — the footer must pick them up.
  percent = 55;
  modelId = "acme/model-y";
  thinkingLevel = "high";

  const after = footer.render(200)[0];
  assert.match(after, /55%/);
  assert.match(after, /acme\/model-y/);
  assert.match(after, /●●●/);

  controller.stop();
});

test("ForgeryUiController: a stale extension context degrades instead of throwing", async () => {
  const store = new ForgeryActivityStore();
  const runner = new AgentRunner({ piBinary: "pi", maxConcurrent: 1 });
  const controller = new ForgeryUiController(store, runner, createCostManager(store), []);
  const { ui, state } = stubUi();

  // Pi invalidates the context after newSession/fork/switchSession/reload —
  // every context getter then throws.
  const ctx = {
    ui,
    get cwd(): string {
      throw new Error("extension context is no longer active");
    },
    get model(): never {
      throw new Error("extension context is no longer active");
    },
    get thinkingLevel(): never {
      throw new Error("extension context is no longer active");
    },
    getContextUsage(): never {
      throw new Error("extension context is no longer active");
    },
  } as unknown as ExtensionContext;

  controller.start(ctx);
  await flush(); // wait for async mount
  const footer = state.footerFactory!(ui, stubTheme(), {});

  assert.doesNotThrow(() => footer.render(200));

  controller.stop();
});

test("ForgeryUiController: the finished widget hides when its retention window ends", async () => {
  const store = new ForgeryActivityStore();
  const runner = new AgentRunner({ piBinary: "pi", maxConcurrent: 1 });
  const controller = new ForgeryUiController(store, runner, createCostManager(store), [], {
    retainMs: 1000,
  });

  let widgetFactory: ((tui: unknown, theme: unknown) => ForgeryWidget) | undefined;
  let renders = 0;
  const ui = {
    theme: stubTheme(),
    tui: { requestRender: () => { renders += 1; } },
    setFooter: () => {},
    setWidget: (_key: string, factory: unknown) => {
      widgetFactory = factory as typeof widgetFactory;
    },
    setStatus: () => {},
    notify: () => {},
  };

  // Capture the heartbeat callback instead of waiting a real second for it.
  const realSetInterval = globalThis.setInterval;
  let heartbeat: (() => void) | undefined;
  (globalThis as unknown as { setInterval: typeof setInterval }).setInterval = ((fn: () => void) => {
    heartbeat = fn;
    return { unref() {} } as unknown as NodeJS.Timeout;
  }) as typeof setInterval;
  try {
    controller.start({ ui, cwd: "/tmp/project" } as unknown as ExtensionContext);
    await flush();
  } finally {
    (globalThis as unknown as { setInterval: typeof setInterval }).setInterval = realSetInterval;
  }
  assert.ok(heartbeat, "controller scheduled its heartbeat");
  const widget = widgetFactory!({}, stubTheme());

  store.start("run-1", { name: "demo" });
  controller.refresh();
  assert.ok(widget.render(80).length > 0, "visible while running");

  store.finish("run-1", true);
  controller.refresh();
  assert.ok(widget.render(80).length > 0, "retained briefly after finishing");

  await new Promise((resolve) => setTimeout(resolve, 1100)); // past retainMs and any pending refresh
  assert.ok(widget.render(80).length > 0, "no refresh ran, so the card is still drawn");
  const before = renders;
  heartbeat!();

  assert.equal(widget.render(80).length, 0, "hidden once retention expires");
  assert.ok(renders > before, "the TUI is repainted so the card actually leaves");

  controller.stop();
});

test("ForgeryUiController.configure applies retainMs before the widget mounts", async () => {
  const store = new ForgeryActivityStore();
  const runner = new AgentRunner({ piBinary: "pi", maxConcurrent: 1 });
  const controller = new ForgeryUiController(store, runner, createCostManager(store), []);
  controller.configure({ retainMs: 0 }); // hide as soon as the run ends

  let widgetFactory: ((tui: unknown, theme: unknown) => ForgeryWidget) | undefined;
  const ui = {
    theme: stubTheme(),
    tui: { requestRender: () => {} },
    setFooter: () => {},
    setWidget: (_key: string, factory: unknown) => {
      widgetFactory = factory as typeof widgetFactory;
    },
    setStatus: () => {},
    notify: () => {},
  };

  controller.start({ ui, cwd: "/tmp/project" } as unknown as ExtensionContext);
  await flush();
  const widget = widgetFactory!({}, stubTheme());

  store.start("run-1", { name: "demo" });
  controller.refresh();
  assert.ok(widget.render(80).length > 0, "visible while running");

  store.finish("run-1", true);
  controller.refresh();
  assert.equal(widget.render(80).length, 0, "retainMs 0 hides immediately");

  controller.stop();
});

test("ForgeryUiController: refresh does not re-notify the store when nothing changed", async () => {
  const store = new ForgeryActivityStore();
  const runner = new AgentRunner({ piBinary: "pi", maxConcurrent: 1 });
  const controller = new ForgeryUiController(store, runner, createCostManager(store), []);
  const { ui } = stubUi();

  let notifications = 0;
  const unsubscribe = store.subscribe(() => {
    notifications += 1;
  });

  const ctx = {
    ui,
    cwd: "/tmp/project",
    model: { id: "acme/model-x" },
    thinkingLevel: "low",
    getContextUsage: () => ({ tokens: 1_000, contextWindow: 10_000, percent: 10 }),
  } as unknown as ExtensionContext;

  controller.start(ctx);
  await flush(); // wait for async mount
  const baseline = notifications;

  controller.refresh();
  controller.refresh();
  controller.refresh();

  assert.equal(notifications, baseline, "idle refresh must not spin the store");

  unsubscribe();
  controller.stop();
});

test("ForgeryUiController: auto-compacts active run when context usage is high", async () => {
  const store = new ForgeryActivityStore();
  const runner = new AgentRunner({ piBinary: "pi", maxConcurrent: 1 });
  const controller = new ForgeryUiController(store, runner, createCostManager(store), []);
  const { ui } = stubUi();

  let percent = 95;
  const ctx = {
    ui,
    cwd: "/tmp/project",
    model: { id: "acme/model-x" },
    thinkingLevel: "low",
    getContextUsage: () => ({ tokens: 9_500, contextWindow: 10_000, percent }),
  } as unknown as ExtensionContext;

  controller.start(ctx);
  await flush(); // wait for async mount

  store.start("run-1", { name: "busy" });
  const run = store.get("run-1")!;
  assert.equal(run.compacts, 0);

  controller.refresh();
  const after = store.get("run-1")!;
  assert.equal(after.compacts, 1, "expected one compact on high context usage");

  // Immediate refresh again — cooldown should prevent a second compact.
  controller.refresh();
  const stillOne = store.get("run-1")!;
  assert.equal(stillOne.compacts, 1, "cooldown should prevent re-compact");

  controller.stop();
});

test("ForgeryUiController: does not auto-compact when context usage is low", async () => {
  const store = new ForgeryActivityStore();
  const runner = new AgentRunner({ piBinary: "pi", maxConcurrent: 1 });
  const controller = new ForgeryUiController(store, runner, createCostManager(store), []);
  const { ui } = stubUi();

  let percent = 30;
  const ctx = {
    ui,
    cwd: "/tmp/project",
    model: { id: "acme/model-x" },
    thinkingLevel: "low",
    getContextUsage: () => ({ tokens: 3_000, contextWindow: 10_000, percent }),
  } as unknown as ExtensionContext;

  controller.start(ctx);
  await flush(); // wait for async mount

  store.start("run-1", { name: "idle" });
  const run = store.get("run-1")!;
  assert.equal(run.compacts, 0);

  controller.refresh();
  const after = store.get("run-1")!;
  assert.equal(after.compacts, 0, "no compact expected at low context usage");

  controller.stop();
});

test("ForgeryUiController: does not auto-compact when no active run", async () => {
  const store = new ForgeryActivityStore();
  const runner = new AgentRunner({ piBinary: "pi", maxConcurrent: 1 });
  const controller = new ForgeryUiController(store, runner, createCostManager(store), []);
  const { ui } = stubUi();

  const ctx = {
    ui,
    cwd: "/tmp/project",
    model: { id: "acme/model-x" },
    thinkingLevel: "low",
    getContextUsage: () => ({ tokens: 9_500, contextWindow: 10_000, percent: 95 }),
  } as unknown as ExtensionContext;

  controller.start(ctx);
  await flush(); // wait for async mount

  // No run started — compact should not throw.
  assert.doesNotThrow(() => controller.refresh());
  assert.equal(store.runs().length, 0);

  controller.stop();
});

test("ForgeryUiController: idle refresh does not read host context usage", async () => {
  const store = new ForgeryActivityStore();
  const runner = new AgentRunner({ piBinary: "pi", maxConcurrent: 1 });
  const controller = new ForgeryUiController(store, runner, createCostManager(store), []);
  const { ui } = stubUi();

  let contextUsageCalls = 0;
  const ctx = {
    ui,
    cwd: "/tmp/project",
    model: { id: "acme/model-x" },
    thinkingLevel: "low",
    getContextUsage: () => {
      contextUsageCalls += 1;
      return { tokens: 1_000, contextWindow: 10_000, percent: 10 };
    },
  } as unknown as ExtensionContext;

  controller.start(ctx);
  await flush(); // wait for async mount

  // No active run: nothing to compact, so the host context getter must not be read
  // during session start / idle (avoid a potentially blocking host call on launch).
  controller.refresh();
  controller.refresh();
  assert.equal(contextUsageCalls, 0, "getContextUsage must not be read when idle");

  // With an active run the getter is read once to decide whether to compact.
  store.start("run-1", { name: "busy" });
  contextUsageCalls = 0;
  controller.refresh();
  assert.equal(contextUsageCalls, 1, "getContextUsage read once when an active run exists");

  controller.stop();
});