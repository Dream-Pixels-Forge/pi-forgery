/**
 * pi-forgery — the single keymap (goal 41 C5).
 *
 * Every key the dashboard and widget react to is declared here once.
 * `handleInput` dispatches through `findBinding`, and the help overlay and
 * bottom hints are generated from the same table, so they cannot drift.
 */

import { matchesKey, type KeyId } from "@earendil-works/pi-tui";

/** Where a binding is active. */
export type KeymapView = "activity" | "inspector" | "filter" | "widget";

export interface KeyBinding {
  view: KeymapView;
  keys: KeyId[];
  /** Action id the component dispatches on. */
  action: string;
  /** Description shown in the help overlay. */
  label: string;
  /** Short label for the bottom hint bar; omit to leave out of the hint. */
  hint?: string;
  /** Display override for the hint keys (e.g. "↑↓" for a pair of bindings). */
  hintKeys?: string;
}

export const KEYMAP: readonly KeyBinding[] = [
  // ── /forgery activity view ──
  { view: "activity", keys: ["tab"], action: "cycleFilter", label: "cycle status filter", hint: "filter" },
  { view: "activity", keys: ["left", "["], action: "prevRun", label: "previous run", hint: "runs", hintKeys: "←→" },
  { view: "activity", keys: ["right", "]"], action: "nextRun", label: "next run" },
  { view: "activity", keys: ["up", "k"], action: "selectUp", label: "select up", hint: "select", hintKeys: "↑↓" },
  { view: "activity", keys: ["down", "j"], action: "selectDown", label: "select down" },
  { view: "activity", keys: ["enter"], action: "details", label: "agent details", hint: "details" },
  { view: "activity", keys: ["s"], action: "stopAgent", label: "stop focused agent" },
  { view: "activity", keys: ["r"], action: "retryAgent", label: "retry focused agent" },
  { view: "activity", keys: ["/"], action: "startFilter", label: "filter agents by text" },
  { view: "activity", keys: ["?"], action: "help", label: "toggle this help", hint: "help" },
  { view: "activity", keys: ["escape", "q"], action: "close", label: "close / back", hint: "close" },
  { view: "activity", keys: ["1"], action: "viewActivity", label: "activity view" },
  { view: "activity", keys: ["2"], action: "viewSettings", label: "settings view" },
  { view: "activity", keys: ["pageUp"], action: "pageUp", label: "page up" },
  { view: "activity", keys: ["pageDown"], action: "pageDown", label: "page down" },
  { view: "activity", keys: ["home"], action: "top", label: "scroll to top" },
  { view: "activity", keys: ["end"], action: "bottom", label: "scroll to bottom" },
  { view: "activity", keys: ["t"], action: "relativeTime", label: "toggle relative time" },
  { view: "activity", keys: ["f"], action: "eventFilter", label: "cycle event filter" },
  { view: "activity", keys: ["w"], action: "timeline", label: "toggle agent timeline" },
  // ── agent inspector drawer ──
  { view: "inspector", keys: ["up", "k"], action: "scrollUp", label: "scroll up", hint: "scroll", hintKeys: "↑↓" },
  { view: "inspector", keys: ["down", "j"], action: "scrollDown", label: "scroll down" },
  { view: "inspector", keys: ["pageUp"], action: "pageUp", label: "page up", hint: "page", hintKeys: "pgup/pgdn" },
  { view: "inspector", keys: ["pageDown"], action: "pageDown", label: "page down" },
  { view: "inspector", keys: ["home"], action: "top", label: "scroll to top" },
  { view: "inspector", keys: ["escape", "q", "enter"], action: "close", label: "close inspector", hint: "close" },
  // ── text filter mode (after `/`) ──
  { view: "filter", keys: ["enter"], action: "apply", label: "apply text filter" },
  { view: "filter", keys: ["escape"], action: "cancel", label: "cancel text filter" },
  { view: "filter", keys: ["backspace", "delete"], action: "erase", label: "delete last character" },
  // ── above-editor widget (when focused) ──
  { view: "widget", keys: ["up", "k"], action: "selectUp", label: "select up", hint: "select", hintKeys: "↑↓" },
  { view: "widget", keys: ["down", "j"], action: "selectDown", label: "select down" },
  { view: "widget", keys: ["enter"], action: "expand", label: "expand / collapse row", hint: "expand" },
  { view: "widget", keys: ["pageUp"], action: "scrollUp", label: "scroll transcript up" },
  { view: "widget", keys: ["pageDown"], action: "scrollDown", label: "scroll transcript down" },
  { view: "widget", keys: ["escape"], action: "back", label: "collapse / back to editor", hint: "back" },
];

/** Section titles for the help overlay. */
export const VIEW_TITLES: Record<KeymapView, string> = {
  activity: "dashboard",
  inspector: "agent inspector",
  filter: "text filter (after /)",
  widget: "widget",
};

export function bindingsFor(view: KeymapView): KeyBinding[] {
  return KEYMAP.filter((b) => b.view === view);
}

/** The binding whose keys match raw terminal `data` in `view`, if any. */
export function findBinding(view: KeymapView, data: string): KeyBinding | undefined {
  return KEYMAP.find((b) => b.view === view && b.keys.some((k) => matchesKey(data, k)));
}

const KEY_SYMBOLS: Partial<Record<string, string>> = {
  up: "↑", down: "↓", left: "←", right: "→", enter: "⏎", escape: "esc",
  pageUp: "pgup", pageDown: "pgdn", backspace: "⌫", delete: "del",
};

/** Human-readable keys, e.g. ["up","k"] → "↑/k". */
export function formatKeys(keys: readonly KeyId[]): string {
  return keys.map((k) => KEY_SYMBOLS[k] ?? k).join("/");
}

/** Bottom hint bar for a view, e.g. "tab filter · ←→ runs · ? help". */
export function hintFor(view: KeymapView): string {
  return bindingsFor(view)
    .filter((b) => b.hint)
    .map((b) => `${b.hintKeys ?? formatKeys(b.keys)} ${b.hint}`)
    .join(" · ");
}
