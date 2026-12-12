/**
 * Goal 41 — A3 (dead colour codes), A6 (run title once), A7 (one spinner frame).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ForgeryActivityStore } from "../src/activity/store.js";
import { renderSurface, scenario, SCENARIOS, stripTheme, WIDTHS } from "./helpers/uiGolden.js";

const FG = String.raw`\x1b\[(?:3[0-7]|9[0-7])m`;
const DEAD_FG = new RegExp(`${FG}${FG}`);
const SPINNER = /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g;

for (const surface of ["dashboard", "widget"] as const) {
  test(`A3 ${surface}: no colour code immediately overridden by another`, () => {
    for (const scn of SCENARIOS) {
      for (const w of WIDTHS) {
        const { snap, ctx } = scenario(scn);
        for (const l of renderSurface(surface, snap, ctx, w)) {
          assert.ok(!DEAD_FG.test(l), `${scn}@${w}: ${JSON.stringify(l)}`);
        }
      }
    }
  });
}

test("A3 completed agent rows are muted after the glyph (numbers included)", () => {
  const { snap, ctx } = scenario("five-mixed-agents");
  const row = renderSurface("dashboard", snap, ctx, 120).find((l) => l.includes("agent-1"))!;
  // The time cell must be inside a muted (37 in stub theme) span.
  assert.match(row, /\x1b\[37m\s*<1s\x1b\[0m/, JSON.stringify(row));
});

test("A6 single run: run title appears once in the dashboard", () => {
  const { snap, ctx } = scenario("one-running-agent");
  const text = renderSurface("dashboard", snap, ctx, 120).map(stripTheme).join("\n");
  assert.equal(text.match(/\bdemo\b/g)?.length, 1, text);
});

test("A6 several runs: tab bar still lists every run", () => {
  const store = new ForgeryActivityStore();
  store.start("r1", { name: "alpha" });
  store.finish("r1", true);
  store.start("r2", { name: "beta" });
  const { ctx } = scenario("idle");
  const text = renderSurface("dashboard", store.snapshot(), ctx, 120).map(stripTheme).join("\n");
  assert.match(text, /alpha/);
  assert.match(text, /beta/);
});

test("A7 one spinner frame per paint", () => {
  for (const offset of [0, 80, 160, 240, 400]) {
    const { snap, ctx } = scenario("five-mixed-agents");
    const shifted = { ...snap, now: snap.now + offset };
    for (const surface of ["dashboard", "widget"] as const) {
      const text = renderSurface(surface, shifted, ctx, 120).map(stripTheme).join("\n");
      const frames = new Set(text.match(SPINNER) ?? []);
      assert.ok(frames.size <= 1, `${surface} +${offset}ms frames: ${[...frames].join(" ")}`);
    }
  }
});
