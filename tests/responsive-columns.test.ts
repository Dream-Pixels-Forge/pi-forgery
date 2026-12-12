/**
 * Goal 41 — A4/A5 (dashboard columns), A8/B7 (widget time column + title).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderSurface, scenario, stripTheme, WIDTHS } from "./helpers/uiGolden.js";

function dashboard(width: number): string[] {
  const { snap, ctx } = scenario("five-mixed-agents");
  return renderSurface("dashboard", snap, ctx, width).map(stripTheme);
}
function widget(width: number): string[] {
  const { snap, ctx } = scenario("five-mixed-agents");
  return renderSurface("widget", snap, ctx, width).map(stripTheme);
}
const headerOf = (lines: string[]) => lines.find((l) => /\bname\b/.test(l) && /\btime\b/.test(l));

test("A4 agent table header has no meaningless ⬤ glyph", () => {
  for (const w of WIDTHS) assert.ok(!dashboard(w).some((l) => l.includes("⬤")), `@${w}`);
});

for (const w of WIDTHS) {
  test(`A5 dashboard header labels are never truncated @ ${w}`, () => {
    const header = headerOf(dashboard(w));
    assert.ok(header, "header with name + time present");
    assert.ok(!header!.includes("…"), header);
  });
  test(`A5 dashboard keeps short activity text whole @ ${w}`, () => {
    assert.ok(dashboard(w).some((l) => l.includes("[queued]")), "[queued] shown in full");
  });
}

test("A5 narrow dashboard drops low-priority columns, wide keeps them all", () => {
  const narrow = headerOf(dashboard(40))!;
  for (const col of ["tokens", "cost", "turns"]) assert.ok(!narrow.includes(col), `40 drops ${col}`);
  const wide = headerOf(dashboard(120))!;
  for (const col of ["turns", "calls", "tokens", "cost", "time"]) assert.ok(wide.includes(col), `120 has ${col}`);
});

for (const w of WIDTHS) {
  test(`A8 widget shows the full elapsed time on agent rows @ ${w}`, () => {
    const rows = widget(w).filter((l) => /agent-\d/.test(l));
    assert.ok(rows.length > 0);
    // A queued agent has not run yet, so it has no time.
    for (const r of rows) assert.ok(/\[q/.test(r) ? r.includes("—") : r.includes("<1s"), r);
  });
}

test("B7 widget title uses the shared summary (agents, no `0 calls`)", () => {
  const title = widget(120)[0];
  assert.ok(!/\b0 calls\b/.test(title), title);
  assert.match(title, /5 agents/);
});
