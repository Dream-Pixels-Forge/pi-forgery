/**
 * pi-forgery — accessible theme wrapper (goal 41 C6).
 *
 * Honours the NO_COLOR convention (https://no-color.org): when the variable
 * is set and non-empty, foreground/background colour is dropped. Text
 * attributes (bold, italic…) are kept — they are not colour, and every
 * status also has a distinct glyph, so no meaning is lost.
 */

import type { Theme } from "@earendil-works/pi-coding-agent";

export function noColor(env: Record<string, string | undefined> = process.env): boolean {
  const v = env.NO_COLOR;
  return v !== undefined && v !== "";
}

/** `theme` unchanged, or a colourless view of it when NO_COLOR is set. */
export function accessibleTheme(
  theme: Theme,
  env: Record<string, string | undefined> = process.env,
): Theme {
  if (!noColor(env)) return theme;
  return new Proxy(theme, {
    get(target, prop, receiver) {
      if (prop === "fg" || prop === "bg") return (_color: unknown, text: string) => text;
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
