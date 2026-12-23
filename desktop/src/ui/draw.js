// Backdrops on a canvas: scenes, gradients, glows, dot layers and patterns (Theme.swift, SceneView and FieldView).
import { rgba } from "../core/color.js";
import { colorStops } from "../core/styles.js";
import { scenes } from "../core/styles-data.js";

const TAU = Math.PI * 2;
const MULT = 6364136223846793005n, INC = 1442695040888963407n;
const u64 = (n) => BigInt.asUintN(64, n);

/** The Mac app's generator, so every preset looks the same on both. */
function seeded(seed) {
  let state = u64(BigInt(seed) * MULT + INC);
  return () => { state = u64(state * MULT + INC); return Number(state >> 33n) / 2 ** 31; };
}
const seedOf = (s, start) => [...s].reduce((h, c) => u64(h * 31n + BigInt(c.codePointAt(0))), BigInt(start));
const range = (from, to, by) => Array.from({ length: Math.max(0, Math.floor((to - from) / by) + 1) }, (_, i) => from + i * by);
const disc = (ctx, x, y, r) => { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU); };
const addStops = (gradient, stops) => { for (const s of stops) gradient.addColorStop(Math.min(1, Math.max(0, s.at)), s.color); return gradient; };

function drawScene(ctx, w, h, id) {
  const s = scenes[id] ?? scenes.lagoon, min = Math.min(w, h);
  ctx.fillStyle = addStops(ctx.createLinearGradient(0, 0, 0, h), [{ color: s.sky[0], at: 0 }, { color: s.sky[1], at: 1 }]);
  ctx.fillRect(0, 0, w, h);
  const sx = w * (0.66 + s.seed * 0.015), sy = h * 0.28, glow = min * 0.32;
  ctx.fillStyle = addStops(ctx.createRadialGradient(sx, sy, 0, sx, sy, glow), [{ color: rgba(s.sun, 0.85), at: 0 }, { color: rgba(s.sun, 0), at: 1 }]);
  ctx.beginPath(); disc(ctx, sx, sy, glow); ctx.fill();
  ctx.fillStyle = rgba(s.sun, 0.88);
  ctx.beginPath(); disc(ctx, sx, sy, glow * 0.34); ctx.fill();
  ctx.fillStyle = rgba(s.dots, 0.55);
  ctx.beginPath();
  for (const [fx, fy, fr] of [[0.78, 0.22, 0.24], [0.14, 0.6, 0.2]]) {
    const cx = w * fx, cy = h * fy, R = min * fr * 1.4;
    for (let y = cy - R; y < cy + R; y += 13) for (let x = cx - R; x < cx + R; x += 13) {
      const d = Math.hypot(x - cx, y - cy) / R;
      if (d < 1) disc(ctx, x, y, 2.6 * (1 - d * d));
    }
  }
  ctx.fill();
  s.layers.forEach((color, i) => {
    const base = h * (0.52 + (i * 0.42) / s.layers.length), amp = h * (0.046 - i * 0.006), freq = 1.2 + i * 0.35, phase = s.seed * 1.3 + i * 2.1;
    ctx.beginPath(); ctx.moveTo(0, h);
    for (let k = 0; k <= 64; k++) { const t = k / 64; ctx.lineTo(t * w, base + Math.sin(t * TAU * freq + phase) * amp + Math.sin(t * TAU * freq * 2.3 + phase * 1.7) * amp * 0.35); }
    ctx.lineTo(w, h); ctx.closePath(); ctx.fillStyle = color; ctx.fill();
  });
}

function drawDots(ctx, w, h, d) {
  const sp = Math.max(8, d.spacing), R = Math.min(w, h) * (0.28 + 0.22 * (d.fade ?? 0.6)), fx = w * (d.focusX ?? 0.8), fy = h * (d.focusY ?? 0.2);
  const next = seeded(seedOf(d.style + d.color, 11));
  const discs = [{ x: fx, y: fy, r: d.style === "cluster" ? R * 0.62 : R }];
  if (d.style === "halftone") discs.push({ x: w - fx * 0.85, y: Math.min(h * 0.82, fy + h * 0.42), r: R * 0.75 });
  if (d.style === "cluster") for (let i = 0; i < 3; i++) {
    const side = (i + (fx > w / 2 ? 1 : 0)) % 2 === 0 ? 0.03 + next() * 0.15 : 0.82 + next() * 0.15;
    discs.push({ x: side * w, y: (0.12 + next() * 0.76) * h, r: R * (0.3 + next() * 0.25) });
  }
  const radius = (s, dist, j) => {
    switch (d.style) {
      case "radial": return d.radius * s * (0.3 + 0.7 * (0.5 + 0.5 * Math.cos((dist / (sp * 1.7)) * Math.PI)));
      case "scatter": return j < 0.45 ? 0 : d.radius * Math.sqrt(s) * (0.45 + j * 0.7);
      case "fade": return d.radius * Math.max(0, 1 - dist / (R * 1.9));
      case "grid": return d.radius * 0.8 * Math.min(1, s * 2.2);
      default: return d.radius * s;
    }
  };
  ctx.beginPath();
  for (const y0 of range(sp / 2, h, sp)) for (const x0 of range(sp / 2, w, sp)) {
    const scatter = d.style === "scatter";
    const x = x0 + (scatter ? (next() - 0.5) * sp * 0.9 : 0), y = y0 + (scatter ? (next() - 0.5) * sp * 0.9 : 0), j = scatter ? next() : 1;
    const s = Math.max(0, ...discs.map((c) => 1 - (Math.hypot(x - c.x, y - c.y) / c.r) ** 2));
    const r = radius(s, Math.hypot(x - fx, y - fy), j);
    if (r > 0.35) disc(ctx, x, y, r);
  }
  ctx.fillStyle = rgba(d.color, d.opacity);
  ctx.fill();
}

const PATTERNS = {
  dots(ctx, w, h) { for (const x of range(9, w, 22)) for (const y of range(9, h, 22)) disc(ctx, x + 1.2, y + 1.2, 1.2); ctx.fill(); },
  grid(ctx, w, h) { for (const x of range(0, w, 28)) { ctx.moveTo(x, 0); ctx.lineTo(x, h); } for (const y of range(0, h, 28)) { ctx.moveTo(0, y); ctx.lineTo(w, y); } ctx.lineWidth = 0.7; ctx.stroke(); },
  halftone(ctx, w, h) { for (const x of range(0, w, 16)) for (const y of range(0, h, 16)) disc(ctx, x, y, 3.2 * Math.max(0.15, 1 - (x / w + y / h) / 2)); ctx.fill(); },
  waves(ctx, w, h) { for (const y of range(30, h, 46)) { ctx.moveTo(0, y); for (const x of range(0, w, 8)) ctx.lineTo(x, y + Math.sin(x / 38 + y / 90) * 7); } ctx.lineWidth = 1.2; ctx.stroke(); },
  hills(ctx, w, h) {
    for (let i = 0; i < 3; i++) {
      const base = h * (0.62 + i * 0.12);
      ctx.beginPath(); ctx.moveTo(0, h);
      for (const x of range(0, w + 8, 8)) ctx.lineTo(x, base - Math.sin(x / (w / (2.2 + i)) + i) * h * 0.07);
      ctx.lineTo(w, h); ctx.closePath(); ctx.globalAlpha = 0.55 + i * 0.2; ctx.fill();
    }
  },
  stars(ctx, w, h, { next }) {
    for (let i = 0; i < Math.floor((w * h) / 5200); i++) { const x = next() * w, y = next() * h * 0.85, big = i % 9 === 0; ctx.beginPath(); disc(ctx, x, y, big ? 1.8 : 0.9); ctx.globalAlpha = big ? 1 : 0.6; ctx.fill(); }
  },
  blobs(ctx, w, h, { next }) {
    ctx.filter = `blur(${Math.min(w, h) * 0.06}px)`;
    for (let i = 0; i < 5; i++) { const r = Math.min(w, h) * (0.18 + next() * 0.22), x = next() * w - r, y = next() * h - r; ctx.beginPath(); ctx.ellipse(x + r * 1.1, y + r * 0.8, r * 1.1, r * 0.8, 0, 0, TAU); ctx.fill(); }
  },
  rings(ctx, w, h, { fx, fy }) { for (const r of range(40, Math.max(w, h) * 1.2, 44)) disc(ctx, w * fx, h * fy, r); ctx.lineWidth = 1; ctx.stroke(); },
  diagonal(ctx, w, h) { for (const x of range(-h, w, 22)) { ctx.moveTo(x, h); ctx.lineTo(x + h, 0); } ctx.lineWidth = 1; ctx.stroke(); },
  window(ctx, w, h) {
    ctx.filter = "blur(24px)";
    for (let i = 0; i < 3; i++) { const x = w * (0.15 + i * 0.16); ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + w * 0.08, 0); ctx.lineTo(x + w * 0.5, h); ctx.lineTo(x + w * 0.38, h); ctx.closePath(); ctx.fill(); }
  },
};

function drawPattern(ctx, w, h, b) {
  const draw = PATTERNS[b.pattern];
  if (!draw) return;
  ctx.save();
  ctx.fillStyle = ctx.strokeStyle = rgba(b.patternColor ?? "#ffffff", b.patternOpacity ?? 0.2);
  ctx.beginPath();
  draw(ctx, w, h, { next: seeded(seedOf(b.pattern, 3)), fx: b.focusX ?? 0.5, fy: b.focusY ?? 0.5 });
  ctx.restore();
}

function drawField(ctx, w, h, b) {
  const max = Math.max(w, h);
  const stops = colorStops(b).map((s) => ({ at: s.at, color: rgba(s.color, s.opacity ?? 1) }));
  const a = ((b.angle ?? 135) * Math.PI) / 180, dx = (Math.cos(a) * w) / 2, dy = (Math.sin(a) * h) / 2;
  const cx = w * (b.focusX ?? 0.5), cy = h * (b.focusY ?? 0.5);
  ctx.fillStyle = addStops(b.radial ? ctx.createRadialGradient(cx, cy, 0, cx, cy, max * 1.1) : ctx.createLinearGradient(w / 2 - dx, h / 2 - dy, w / 2 + dx, h / 2 + dy), stops);
  ctx.fillRect(0, 0, w, h);
  if (b.glow) {
    const gx = w * (b.glowX ?? 0.5), gy = h * (b.glowY ?? 0.2);
    ctx.fillStyle = addStops(ctx.createRadialGradient(gx, gy, 0, gx, gy, max * 0.55), [{ color: rgba(b.glow, 0.7), at: 0 }, { color: rgba(b.glow, 0), at: 1 }]);
    ctx.fillRect(0, 0, w, h);
  }
  if (b.dots) drawDots(ctx, w, h, b.dots);
  if (b.pattern) drawPattern(ctx, w, h, b);
  if (b.grain > 0) {
    const next = seeded(7), n = Math.floor(((w * h) / 40) * Math.min(b.grain, 0.2));
    for (let i = 0; i < n; i++) { ctx.fillStyle = i % 2 ? "rgba(0,0,0,.18)" : "rgba(255,255,255,.18)"; ctx.fillRect(next() * w, next() * h, 1, 1); }
  }
}

/** Draws everything except uploaded images and the blur/faded overlay, which CSS adds. */
export function drawBackdrop(ctx, w, h, b) {
  if (b.kind === "image") drawScene(ctx, w, h, b.image);
  else if (b.kind === "gradient" || b.kind === "field") drawField(ctx, w, h, b);
  else { ctx.fillStyle = b.kind === "solid" ? b.color ?? "#e9e6df" : "#ecebe8"; ctx.fillRect(0, 0, w, h); }
}
export const backdropAsset = (b) => (b.kind === "image" && b.image?.startsWith("asset:") ? b.image.slice(6) : null);
