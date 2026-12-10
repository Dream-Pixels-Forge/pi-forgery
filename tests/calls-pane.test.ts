/**
 * Goal 41 — B8: a run with host calls but no agents must not look empty;
 * B9: singular "1 agent".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderSurface, scenario, stripTheme, WIDTHS } from "./helpers/uiGolden.js";

const render = (surface: "dashboard" | "widget", scn: string, w: number) => {
  const { snap, ctx } = scenario(scn);
  return renderSurface(surface, snap, ctx, w).map(stripTheme);
};

for (const w of WIDTHS) {
  test(`B8 dashboard lists every host call with its status @ ${w}`, () => {
    const lines = render("dashboard", "parallel-calls", w);
    for (const [ref, glyph] of [["pi.read", "⠋"], ["pi.bash", "✗"], ["agents.run", "✓"]] as const) {
      const row = lines.find((l) => l.includes(ref.slice(0, Math.min(ref.length, 7))));
      assert.ok(row, `${ref} row @${w}:\n${lines.join("\n")}`);
      assert.ok(row!.includes(glyph), `${ref} shows ${glyph}: ${row}`);
    }
  });
}

test("B8 widget body lists host calls when the run has no agents", () => {
  const lines = render("widget", "parallel-calls", 80);
  assert.ok(lines.some((l) => l.includes("pi.read")), lines.join("\n"));
  assert.ok(lines.some((l) => l.includes("pi.bash")), lines.join("\n"));
});

test("B8 failed call shows its error inline", () => {
  const lines = render("dashboard", "parallel-calls", 120);
  const row = lines.find((l) => l.includes("pi.bash"))!;
  assert.ok(row.includes("✗") && row.includes("exit 1"), row);
});

test("B9 dashboard summary uses the singular for one agent", () => {
  const text = render("dashboard", "one-running-agent", 120).join("\n");
  assert.match(text, /\b1 agent\b/);
  assert.doesNotMatch(text, /\b1 agents\b/);
});
