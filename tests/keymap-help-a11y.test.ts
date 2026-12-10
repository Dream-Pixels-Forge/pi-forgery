/**
 * Goal 41 — C5 (help + hints generated from one keymap) and
 * C6 (status words, NO_COLOR).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { visibleWidth as vw } from "@earendil-works/pi-tui";
import { ForgeryDashboard } from "../src/ui/dashboard.js";
import { KEYMAP, bindingsFor, formatKeys, hintFor, type KeymapView } from "../src/ui/keymap.js";
import { accessibleTheme } from "../src/ui/theme.js";
import { golden, renderSurface, scenario, stripTheme, stubTheme, UPDATE } from "./helpers/uiGolden.js";

function dashboard(scn = "five-mixed-agents") {
  const { snap } = scenario(scn);
  let renders = 0;
  const dash = new ForgeryDashboard(
    { requestRender: () => { renders++; } } as never,
    stubTheme(),
    {} as never,
    {
      snapshot: () => snap,
      done: () => {},
      hostCalls: [],
      agentConfig: { maxConcurrent: 4, piBinary: "pi" },
      runner: { stop: () => {}, retry: async () => {} } as never,
    },
  );
  return dash;
}

// ── C5 ───────────────────────────────────────────────────────────────────

test("C5 dashboard and widget never match keys outside the keymap", () => {
  for (const file of ["src/ui/dashboard.ts", "src/ui/widget.ts"]) {
    const src = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(src, /matchesKey\(data,\s*['"]/, `${file} has a hard-coded key check`);
    assert.doesNotMatch(src, /case "\\u001b|case "[a-z]":/, `${file} switches on raw key data`);
  }
});

test("C5 every binding has a handler: dispatching its keys never throws", () => {
  for (const view of ["activity", "inspector", "filter"] as KeymapView[]) {
    for (const b of bindingsFor(view)) {
      for (const k of b.keys) {
        const dash = dashboard();
        if (view === "inspector") dash.handleInput("\r"); // open details on focused agent
        if (view === "filter") dash.handleInput("/");
        assert.doesNotThrow(() => dash.handleInput(keyData(k)), `${view}:${k}`);
      }
    }
  }
});

test("C5 help overlay lists every dashboard binding, and only those", () => {
  const dash = dashboard();
  dash.handleInput("?");
  const help = dash.render(120).map(stripTheme).join("\n");
  const dashboardBindings = KEYMAP.filter((b) => b.view !== "widget");
  for (const b of dashboardBindings) {
    assert.ok(help.includes(b.label), `help lists "${b.label}"`);
    assert.ok(help.includes(formatKeys(b.keys)), `help lists keys ${formatKeys(b.keys)}`);
  }
  const rows = help.split("\n").filter((l) => /^│ {3}\S/.test(l));
  assert.equal(rows.length, dashboardBindings.length, "one help row per binding");
});

test("C5 bottom hints are generated from the keymap", () => {
  const activity = dashboard().render(120).map(stripTheme);
  assert.ok(activity[activity.length - 1].includes(hintFor("activity")), activity.at(-1));
  assert.ok(!activity.join("\n").includes("tab panes"), "stale hint text removed");
  for (const view of ["activity", "inspector", "widget"] as KeymapView[]) {
    for (const part of hintFor(view).split(" · ")) {
      const label = part.slice(part.indexOf(" ") + 1);
      assert.ok(bindingsFor(view).some((b) => b.hint === label), `${view} hint "${part}" is a binding`);
    }
  }
});

test("C5 help overlay fits the terminal width exactly", () => {
  for (const w of [40, 80, 120]) {
    const dash = dashboard();
    dash.handleInput("?");
    for (const l of dash.render(w)) assert.equal(vw(l), w);
  }
});

// ── C6 ───────────────────────────────────────────────────────────────────

test("C6 inspector names the status in words, not only a glyph/colour", () => {
  for (const [scn, word] of [["failed-run", "failed"], ["one-running-agent", "running"]] as const) {
    const dash = dashboard(scn);
    dash.handleInput("\r");
    const text = dash.render(100).map(stripTheme).join("\n");
    assert.match(text, new RegExp(`status: \\S+ ${word}`), text);
  }
});

const COLOR_SGR = /\x1b\[(?:[0-9;]*;)?(?:3[0-9]|4[0-9]|9[0-7]|10[0-7])(?:;[0-9;]*)?m/;

test("C6 accessibleTheme strips colour only when NO_COLOR is set and non-empty", () => {
  const base = stubTheme();
  assert.equal(accessibleTheme(base, { NO_COLOR: "1" }).fg("error" as never, "x"), "x");
  assert.equal(accessibleTheme(base, { NO_COLOR: "" }).fg("error" as never, "x"), base.fg("error" as never, "x"));
  assert.equal(accessibleTheme(base, {}), base);
});

for (const surface of ["dashboard", "widget", "footer"] as const) {
  test(`C6 NO_COLOR ${surface}: no colour codes, golden at 80 cols`, () => {
    const { snap, ctx } = scenario("five-mixed-agents");
    const theme = accessibleTheme(stubTheme(), { NO_COLOR: "1" });
    const lines = renderSurface(surface, snap, ctx, 80, { theme });
    for (const l of lines) {
      assert.ok(!COLOR_SGR.test(l), JSON.stringify(l));
      assert.equal(vw(l), surface === "footer" ? vw(l) : 80);
    }
    const content = lines.join("\n") + "\n";
    if (UPDATE || golden(surface, "five-mixed-agents-nocolor", 80) === undefined) {
      golden(surface, "five-mixed-agents-nocolor", 80, content);
    }
    assert.equal(content, golden(surface, "five-mixed-agents-nocolor", 80));
  });
}

test("C6 controller routes every surface through accessibleTheme", () => {
  const src = fs.readFileSync("src/ui/controller.ts", "utf8");
  assert.ok((src.match(/accessibleTheme\(/g) ?? []).length >= 3, "dashboard, widget and footer");
});

/** Raw terminal data for a KeyId, for driving handleInput in tests. */
function keyData(k: string): string {
  const map: Record<string, string> = {
    up: "\u001b[A", down: "\u001b[B", right: "\u001b[C", left: "\u001b[D",
    enter: "\r", escape: "\u001b", tab: "\t", pageUp: "\u001b[5~", pageDown: "\u001b[6~",
    home: "\u001b[H", end: "\u001b[F", backspace: "\u007f", delete: "\u001b[3~",
  };
  return map[k] ?? k;
}
