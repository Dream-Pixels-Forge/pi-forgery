#!/usr/bin/env node
/**
 * Verify the dist bundle loads under plain Node and registers everything.
 *
 * Imports `dist/index.js` (run `npm run build` first) and invokes the default
 * factory against a mock ExtensionAPI, asserting that the extension registers:
 *   - the `forgery_exec` tool
 *   - the `/forgery` command
 *   - both shortcuts (ctrl+alt+f, ctrl+alt+e)
 *   - the session_start / session_shutdown hooks
 *
 * This is the gate for "the dist bundle is directly importable under plain
 * Node ESM" — the failure mode that shipped in v0.5.2 and earlier, where
 * `tsc`'s extensionless relative imports made `dist/` unloadable outside
 * Pi's jiti loader.
 */
import { access } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distEntry = path.join(root, "dist", "index.js");

const require = createRequire(import.meta.url);

function fail(message) {
  console.error(`verify-dist: FAIL — ${message}`);
  process.exit(1);
}

async function main() {
  try {
    await access(distEntry);
  } catch {
    fail(
      "dist/index.js not found — run `npm run build` (or `pnpm run build`) first",
    );
  }

  // Dynamic import proves plain Node ESM can resolve the whole module graph.
  const mod = await import(distEntry);
  if (typeof mod.default !== "function") {
    fail("dist/index.js has no default export function");
  }

  /** Mock ExtensionAPI that records every registration. */
  const registered = {
    tools: [],
    commands: [],
    shortcuts: [],
    events: [],
  };
  const mockPi = {
    registerTool: (tool) => {
      if (!tool?.name) fail("registerTool called without a tool name");
      registered.tools.push(tool.name);
    },
    registerCommand: (name, def) => {
      if (typeof def?.handler !== "function") {
        fail(`registerCommand(${name}) without a handler function`);
      }
      registered.commands.push(name);
    },
    registerShortcut: (key, def) => {
      if (typeof def?.handler !== "function") {
        fail(`registerShortcut(${key}) without a handler function`);
      }
      registered.shortcuts.push(key);
    },
    on: (event, handler) => {
      if (typeof handler !== "function") {
        fail(`on(${event}) without a handler function`);
      }
      registered.events.push(event);
    },
  };

  mod.default(mockPi);

  const expect = {
    tools: ["forgery_exec"],
    commands: ["forgery"],
    shortcuts: ["ctrl+alt+f", "ctrl+alt+e"],
    events: ["session_start", "session_shutdown"],
  };
  for (const [kind, wanted] of Object.entries(expect)) {
    const missing = wanted.filter((name) => !registered[kind].includes(name));
    if (missing.length > 0) {
      fail(
        `missing ${kind}: ${missing.join(", ")} (registered: ${registered[kind].join(", ")})`,
      );
    }
  }

  console.log(
    `verify-dist: OK — plain-Node import registered ${registered.tools.join(", ")}, ` +
      `/${registered.commands.join(", /")}, ${registered.shortcuts.length} shortcuts, ` +
      `${registered.events.length} lifecycle hooks`,
  );
}

main().catch((err) => {
  fail(err?.stack ?? String(err));
});
