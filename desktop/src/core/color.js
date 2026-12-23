// Colour maths shared with Draft for macOS (Styles.swift, `ColorMath`): WCAG contrast on sRGB hex.
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const READABLE = 4.5;

export function rgb(hex) {
  let h = String(hex ?? "").trim().replace("#", "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  const n = Number.parseInt(h.slice(0, 6), 16) || 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function toHex(r, g, b) {
  return `#${[r, g, b].map((c) => Math.round(clamp01(c) * 255).toString(16).padStart(2, "0")).join("")}`;
}

export function rgba(hex, alpha = 1) {
  const [r, g, b] = rgb(hex).map((c) => Math.round(c * 255));
  return `rgba(${r},${g},${b},${alpha})`;
}

export function luminance(hex) {
  const f = (s) => (s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = rgb(hex).map(f);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export const isDark = (hex) => luminance(hex) < 0.22;

export function mix(a, b, t) {
  const x = rgb(a), y = rgb(b);
  return toHex(...x.map((c, i) => c + (y[i] - c) * t));
}

/** The colour nearest to `text` (moved toward black or white) that reaches `target` contrast on `page`. */
export function readable(text, page, target = READABLE) {
  if (contrast(text, page) >= target) return text;
  const end = isDark(page) ? "#ffffff" : "#000000";
  for (let i = 1; i <= 100; i++) {
    const c = mix(text, end, i / 100);
    if (contrast(c, page) >= target) return c;
  }
  return end;
}

/** Stable value in 0..<1 per id and salt (FNV-1a), for hand-made variation. */
export function variation(id, salt = 0) {
  let h = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(`${id}#${salt}`)) h = BigInt.asUintN(64, (h ^ BigInt(b)) * 0x100000001b3n);
  return Number(h % 10000n) / 10000;
}
