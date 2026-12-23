// Document styles: built-in, backdrop presets and the user's own (Styles.swift, Backgrounds.swift).
import { builtInStyles, presetStyles } from "./styles-data.js";
import { contrast, mix, rgb, toHex } from "./color.js";

const PAPER_DARK = {
  backdrop: { kind: "solid", color: "#19191b" }, pageColor: "#232325", textColor: "#e7e4de", shellTint: "#1f1f21",
};
export const MAX_STOPS = 8;

export function allStyles(userStyles = []) {
  const mine = [...userStyles].sort((a, b) => (Number(!!b.pinned) - Number(!!a.pinned)) || a.createdAt - b.createdAt);
  return [...builtInStyles, ...presetStyles, ...mine];
}

export function styleById(id, userStyles = []) {
  return allStyles(userStyles).find((s) => s.id === id) ?? builtInStyles[0];
}

/** Style tokens with the document's sparse overrides applied. */
export function resolveStyle(appearance, userStyles = []) {
  const overrides = Object.fromEntries(Object.entries(appearance?.overrides ?? {}).filter(([, v]) => v != null));
  return { ...styleById(appearance?.styleId, userStyles).tokens, ...overrides };
}

/** What the editor shows: an untouched Paper page turns dark with a dark app. The file is not changed. */
export function styleForDisplay(appearance, { dark, userStyles = [] }) {
  const tokens = resolveStyle(appearance, userStyles);
  const o = appearance?.overrides ?? {};
  const untouchedPaper = (appearance?.styleId ?? "paper") === "paper" && !o.pageColor && !o.textColor && !o.backdrop;
  return dark && untouchedPaper ? { ...tokens, ...PAPER_DARK } : tokens;
}

/** Colour shown around a document's preview in the library. */
export function tintOf(tokens) {
  const { kind, color, from } = tokens.backdrop;
  if (kind === "solid") return color ?? "#d9d4ca";
  if (kind === "gradient") return from ?? tokens.accent;
  if (kind === "image") return tokens.accent;
  return "#d9d4ca";
}

export function colorStops(b) {
  if (b.stops?.length >= 2) return [...b.stops].sort((x, y) => x.at - y.at);
  if (b.kind === "gradient" || b.kind === "field") return [{ color: b.from ?? "#ffd36e", at: 0 }, { color: b.to ?? "#ff8a5c", at: 1 }];
  const c = b.color ?? "#e9e6df";
  return [{ color: c, at: 0 }, { color: c, at: 1 }];
}

const withStops = (b, stops) => { const { from: _f, to: _t, ...rest } = b; return { ...rest, stops }; };

export function addStop(b) {
  const s = colorStops(b);
  if (s.length >= MAX_STOPS) return b;
  const gaps = s.slice(1).map((x, i) => x.at - s[i].at);
  const i = gaps.indexOf(Math.max(...gaps));
  const middle = { color: mix(s[i].color, s[i + 1].color, 0.5), at: (s[i].at + s[i + 1].at) / 2 };
  return withStops(b, [...s.slice(0, i + 1), middle, ...s.slice(i + 1)]);
}

export function removeStop(b, i) {
  const s = colorStops(b);
  return s.length <= 2 ? b : withStops(b, s.filter((_, k) => k !== i));
}

export function updateStop(b, i, patch) {
  return withStops(b, colorStops(b).map((s, k) => (k === i ? { ...s, ...patch } : s)));
}

/** Colours change places; every position stays where it was. */
export function moveStop(b, i, by) {
  const s = colorStops(b), j = i + by;
  if (!s[i] || !s[j]) return b;
  const at = (k, from) => { const { at: _at, ...look } = s[from]; return { ...look, at: s[k].at }; };
  return withStops(b, s.map((x, k) => (k === i ? at(i, j) : k === j ? at(j, i) : x)));
}

export function stopContrast(b) {
  const c = colorStops(b).map((s) => s.color);
  return Math.max(1, ...c.flatMap((a) => c.map((x) => contrast(a, x))));
}

/** A calmer version: stops move toward their average until the jump is at most `limit`. */
export function softened(b, limit = 4.5) {
  const s = colorStops(b);
  const avg = toHex(...[0, 1, 2].map((k) => s.reduce((sum, x) => sum + rgb(x.color)[k], 0) / s.length));
  for (let step = 0; step <= 20; step++) {
    const next = withStops(b, s.map((x) => ({ ...x, color: mix(x.color, avg, step / 20) })));
    if (stopContrast(next) <= limit) return next;
  }
  return b;
}
