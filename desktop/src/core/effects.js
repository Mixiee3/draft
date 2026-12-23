// Inline text effects and block decorations (TextEffects.swift): attributes → CSS values.
import { contrast, mix, readable, rgba } from "./color.js";
import { spectrumPalettes } from "./styles-data.js";

export const TEXT_EFFECTS = [
  { kind: "accent", name: "Accent" }, { kind: "gradient", name: "Gradient" }, { kind: "glow", name: "Glow" }, { kind: "shadow", name: "Shadow" },
  { kind: "outline", name: "Outline" }, { kind: "lift", name: "Lift" }, { kind: "emboss", name: "Emboss" }, { kind: "spectrum", name: "Spectrum" },
];
export const BLOCK_EFFECTS = [
  { kind: "focus", name: "Focus", use: "An accent bar for the one paragraph to remember" },
  { kind: "block", name: "Block", use: "A quiet tinted box" },
  { kind: "gradient", name: "Gradient", use: "A soft accent wash for a summary or key definition" },
  { kind: "glass", name: "Glass", use: "A frosted card for a short aside" },
  { kind: "glow", name: "Glow", use: "A lit edge for a single warning or decision" },
  { kind: "accent", name: "Accent", use: "An accent underline for section titles" },
];
export const SPECTRUM_SPEEDS = { still: 0, slow: 9, normal: 6, fast: 3.5 };
const HEX = /^#[0-9a-f]{6}$/i;
export const DEFAULT_INTENSITY = 0.6;
const READABLE = 4.5;

const hexOr = (c, fallback) => (HEX.test(c ?? "") ? c : fallback);

function gradientCss(a, colors) {
  const at = String(a.at ?? "").split(",").map(Number);
  const positions = at.length === colors.length && at.every((x) => x >= 0 && x <= 100) ? at : null;
  const stops = colors.map((c, i) => (positions ? `${c} ${positions[i]}%` : c)).join(", ");
  if (typeof a.focusX === "number" && typeof a.focusY === "number") return `radial-gradient(farthest-corner at ${a.focusX * 100}% ${a.focusY * 100}%, ${stops})`;
  return `linear-gradient(${(Number(a.angle) || 0) + 90}deg, ${stops})`;
}

const clipped = (image, extra = "") => `background-image:${image};-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent;${extra}`;

function spectrumCss(a, page) {
  const seconds = SPECTRUM_SPEEDS[a.speed] ?? SPECTRUM_SPEEDS.slow;
  const colors = paletteOf(a.palette).colors.map((c) => readable(c, page)).join(", ");
  const motion = seconds ? `animation:draft-spectrum ${seconds}s linear infinite ${a.direction === "backward" ? "reverse" : "normal"};` : "";
  return clipped(`linear-gradient(90deg, ${colors})`, `background-size:200% 100%;background-repeat:repeat-x;${motion}`.replace("200%", seconds ? "200%" : "100%"));
}

const ownStops = (a) => { const own = String(a.stops ?? "").split(",").filter((c) => HEX.test(c)); return own.length >= 2 ? own : null; };
/** The colours of a gradient: its own, or the ones made from the page. */
export const gradientStops = (a, { accent, text, page }) => ownStops(a) ?? [readable(accent, page), mix(accent, text, 0.55)];
export const paletteOf = (id) => spectrumPalettes.find((p) => p.id === id) ?? spectrumPalettes[0];
/** The colours that fill the letters, each readable on the page; none for effects around them. */
export function effectColors(a, colors) {
  const list = { accent: () => [hexOr(a.color, colors.accent)], gradient: () => gradientStops(a, colors), spectrum: () => paletteOf(a.palette).colors }[a.kind]?.() ?? [];
  return list.map((c) => readable(c, colors.page));
}
/** Whether a chosen colour had to change to stay readable. */
export const effectAdjusted = (a, page) => ({ accent: [a.color].filter(Boolean), gradient: ownStops(a) ?? [] }[a.kind] ?? []).some((c) => contrast(c, page) < READABLE);
/** One still colour, for systems that ask for more contrast. */
const plainCss = (a, colors) => { const [first] = effectColors(a, colors); return first ? `color:${first}` : ""; };

/** Inline CSS for an `effect` mark; unknown or malformed values fall back to safe defaults. */
export function effectCss(attrs, { accent, text, page, plain }) {
  const a = attrs?.kind ? attrs : { ...attrs, kind: "accent" };
  if (plain) return plainCss(a, { accent, text, page });
  const color = hexOr(a.color, accent);
  const k = Number.isFinite(a.intensity) ? Math.min(1, Math.max(0, a.intensity)) : DEFAULT_INTENSITY;
  switch (a.kind) {
    case "gradient": return clipped(gradientCss(a, effectColors(a, { accent, text, page })));
    case "spectrum": return spectrumCss(a, page);
    case "glow": return `text-shadow:0 0 ${6 + 10 * k}px ${rgba(color, 0.35 + 0.6 * k)},0 0 ${2 + 3 * k}px ${rgba(color, 0.3 + 0.4 * k)}`;
    case "shadow": return `text-shadow:0 ${1 + 2 * k}px ${2 + 5 * k}px ${rgba(hexOr(a.color, "#000000"), 0.2 + 0.4 * k)}`;
    case "outline": return `-webkit-text-stroke:${(0.6 + 0.9 * k).toFixed(2)}px ${readable(color, page)};-webkit-text-fill-color:transparent`;
    case "lift": return `text-shadow:${(1 + 1.5 * k).toFixed(1)}px ${(1 + 1.5 * k).toFixed(1)}px 0 ${rgba(color, 0.35 + 0.35 * k)}`;
    case "emboss": return `text-shadow:0 1px 0 rgba(255,255,255,${0.3 + 0.5 * k}),0 -1px 0 ${rgba(hexOr(a.color, "#000000"), 0.15 + 0.3 * k)}`;
    default: return `color:${readable(color, page)}`;
  }
}
