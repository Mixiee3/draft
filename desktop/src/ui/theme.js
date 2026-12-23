// App colours for light, dark and "take the open document's tint" (Theme.swift, `Tokens`).
import { isDark, mix, rgba } from "../core/color.js";

const LIGHT = {
  shell: "#e9e7e2", rail: "#f5f4f1", canvas: "#f8f7f4", card: "#ffffff", text: "#1f1f1d", secondary: "#6f6e69", tertiary: "#85847f", line: "rgba(0,0,0,.07)",
  hover: "rgba(0,0,0,.045)", selected: "rgba(0,0,0,.075)", pill: "#ffffff", pillBorder: "rgba(0,0,0,.09)", panel: "#faf9f6", field: "rgba(0,0,0,.05)", danger: "#c62f3b",
};
const DARK = {
  shell: "#1f1f20", rail: "#2a2a2b", canvas: "#2d2d2e", card: "#3a3a3b", text: "#f1f0ee", secondary: "#a9a8a4", tertiary: "#8e8d8a", line: "rgba(255,255,255,.08)",
  hover: "rgba(255,255,255,.06)", selected: "rgba(255,255,255,.11)", pill: "#111112", pillBorder: "rgba(255,255,255,.06)", panel: "#2b2b2c", field: "rgba(255,255,255,.07)", danger: "#ff7b82",
};

function tinted(base, tint, dark) {
  const tintDark = isDark(tint);
  if (dark && !tintDark) return base; // in dark mode only dark tints apply
  return {
    ...base, shell: tint, rail: tintDark ? mix(tint, "#ffffff", 0.05) : mix(tint, "#ffffff", 0.55), text: tintDark ? "#f1f0ee" : "#1f1f1d", secondary: tintDark ? "#bdbbc8" : "#5f5e59", tertiary: tintDark ? "#a09eac" : "#74736d",
    hover: tintDark ? "rgba(255,255,255,.07)" : "rgba(0,0,0,.05)", selected: tintDark ? "rgba(255,255,255,.13)" : "rgba(255,255,255,.75)", line: tintDark ? "rgba(255,255,255,.09)" : "rgba(0,0,0,.07)",
  };
}

const toVars = (tokens) => Object.fromEntries(Object.entries(tokens).map(([k, v]) => [`--${k}`, v]));

export function applyTheme({ dark, accent }) {
  const root = document.documentElement;
  const vars = { ...toVars(dark ? DARK : LIGHT), "--accent": accent, "--accent-soft": rgba(accent, dark ? 0.24 : 0.13), "--accent-text": dark ? mix(accent, "#ffffff", 0.35) : mix(accent, "#000000", 0.18) };
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.classList.toggle("dark", dark);
}
/** Style for the window frame and rail when a document lends its tint. */
export const shellStyle = (dark, tint) => (tint ? toVars(tinted(dark ? DARK : LIGHT, tint, dark)) : {});
