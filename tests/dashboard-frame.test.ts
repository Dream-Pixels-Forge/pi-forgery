/**
 * Goal 41 — A1/A2: the dashboard frame must fill the terminal width exactly,
 * draw both side borders on every row, and close with bottom corners.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { visibleWidth as vw } from "@earendil-works/pi-tui";
import { panel } from "../src/ui/format.js";
import { renderSurface, scenario, SCENARIOS, stripTheme, WIDTHS } from "./helpers/uiGolden.js";

test("A1 panel with width: every line is exactly that width", () => {
  const lines = panel(["short", "x".repeat(200)], { title: "t", bottom: "hint", width: 30 });
  for (const l of lines) assert.equal(vw(l), 30, JSON.stringify(l));
});

test("A2 panel bottom border with a hint uses bottom corners", () => {
  const lines = panel(["a"], { title: "t", bottom: "hint", width: 20 });
  const last = lines[lines.length - 1];
  assert.ok(last.startsWith("╰") && last.endsWith("╯"), last);
});

for (const scn of SCENARIOS) {
  for (const width of WIDTHS) {
    test(`A1/A2 dashboard frame intact: ${scn} @ ${width}`, () => {
      const { snap, ctx } = scenario(scn);
      const lines = renderSurface("dashboard", snap, ctx, width).map(stripTheme);
      assert.ok(lines.length >= 2);
      const first = lines[0];
      const last = lines[lines.length - 1];
      assert.ok(first.startsWith("╭") && first.endsWith("╮"), `top: ${first}`);
      assert.ok(last.startsWith("╰") && last.endsWith("╯"), `bottom: ${last}`);
      for (const l of lines) {
        assert.equal(vw(l), width, `width of ${JSON.stringify(l)}`);
      }
      for (const l of lines.slice(1, -1)) {
        assert.ok(l.startsWith("│") && l.endsWith("│"), `side borders: ${l}`);
      }
    });
  }
}
