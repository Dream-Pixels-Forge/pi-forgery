#!/usr/bin/env node
/**
 * End-to-end install gate, offline and without an API key.
 *
 * 1. Installs this repository as a pi extension with the real `pi` CLI
 *    (the devDependency build of pi-coding-agent) into a throwaway agent dir.
 * 2. Starts an offline `pi --mode rpc --no-session` from a clean project dir
 *    and asserts the extension's factory actually ran: its UI registrations
 *    (`setWidget` / `setStatus` with the `forgery` keys) appear in the RPC
 *    stream.
 *
 * This proves the full install path: package.json `pi.extensions` wiring is
 * discoverable, pi loads the TypeScript source through its jiti loader, and
 * the default factory executes and registers its UI.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const piBin = path.join(root, "node_modules", ".bin", "pi");

function fail(message) {
  console.error(`verify-install: FAIL — ${message}`);
  process.exit(1);
}

function runPi(args, cwd, timeoutMs) {
  const res = spawnSync(piBin, args, {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    input: "",
    env: {
      ...process.env,
      PI_OFFLINE: "1",
      PI_CODING_AGENT_DIR: agentDir,
      PI_CODING_AGENT_SESSION_DIR: path.join(agentDir, "sessions"),
    },
  });
  return {
    code: res.status,
    output: `${res.stdout ?? ""}\n${res.stderr ?? ""}`,
  };
}

if (!existsSync(piBin)) {
  fail(
    "pi binary not found at node_modules/.bin/pi — install devDependencies first (`pnpm install`)",
  );
}

const agentDir = mkdtempSync(path.join(tmpdir(), "pf-agent-"));
const projectDir = mkdtempSync(path.join(tmpdir(), "pf-project-"));
process.on("exit", () => {
  rmSync(agentDir, { recursive: true, force: true });
  rmSync(projectDir, { recursive: true, force: true });
});

// ── 1. real `pi install` of this repo ─────────────────────────────────────
const install = runPi(["install", root, "--no-approve"], projectDir, 120_000);
if (install.code !== 0) {
  fail(`pi install exited ${install.code}:\n${install.output.slice(-2000)}`);
}

const settingsPath = path.join(agentDir, "settings.json");
if (!existsSync(settingsPath)) {
  fail(`pi install wrote no settings.json at ${settingsPath}`);
}
const settings = readFileSync(settingsPath, "utf8");
if (!settings.split("\n").some((line) => line.includes(path.basename(root)))) {
  fail(`settings.json does not reference this package:\n${settings}`);
}

// ── 2. offline RPC session from a clean project dir ───────────────────────
const rpc = runPi(["--no-session", "--mode", "rpc"], projectDir, 120_000);
if (rpc.code !== 0) {
  fail(`pi --mode rpc exited ${rpc.code}:\n${rpc.output.slice(-2000)}`);
}

const factoryRan =
  rpc.output.includes('"widgetKey":"forgery"') &&
  rpc.output.includes('"statusKey":"forgery"');
if (!factoryRan) {
  fail(
    "the forgery extension factory did not run — no forgery setWidget/setStatus in the RPC stream:\n" +
      rpc.output.slice(-2000),
  );
}

console.log(
  "verify-install: OK — pi installed the package, loaded the TypeScript source, " +
    "and the forgery factory registered its UI in a clean offline session",
);
