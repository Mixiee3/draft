// Sketches: an `image` block that also keeps its strokes as vectors in `attrs.sketch` (Sketch.swift).
// Points are x, y, pressure triples in canvas units.
import { rgba } from "./color.js";

export const SKETCH_SIZE = { w: 800, h: 500 };
export const SKETCH_INK = "#1c1c1c"; // ink in the stored picture; the editor uses the page's text colour
const LOOKS = { pen: { alpha: 1, factor: 1, cap: "round" }, marker: { alpha: 0.9, factor: 2.2, cap: "round" }, highlighter: { alpha: 0.35, factor: 4, cap: "square" } };
const MIN_WIDTH = 0.6, JITTER = 0.8, ERASER_MIN = 8, TAU = Math.PI * 2;

const isStroke = (s) => s && Array.isArray(s.p) && s.p.length >= 3 && s.p.every(Number.isFinite);
/** The drawable part of `attrs.sketch`, or null when there is none. */
export function sketchOf(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const size = (v, fallback) => (Number.isFinite(v) && v > 0 && v <= 10_000 ? v : fallback);
  return { w: size(raw.w, SKETCH_SIZE.w), h: size(raw.h, SKETCH_SIZE.h), strokes: (Array.isArray(raw.strokes) ? raw.strokes : []).filter(isStroke).map((s) => ({ t: LOOKS[s.t] ? s.t : "pen", c: /^#[0-9a-f]{6}$/i.test(s.c ?? "") ? s.c : "ink", s: Number.isFinite(s.s) ? s.s : 3, p: s.p })) };
}
export const roundedStroke = (s) => ({ ...s, p: s.p.map((n) => Math.round(n * 10) / 10) });

/** Points closer than the hand's jitter to the last one are dropped. */
export function withPoint(points, x, y, pressure) {
  const n = points.length;
  return n && Math.hypot(x - points[n - 3], y - points[n - 2]) < JITTER ? points : [...points, x, y, pressure];
}

function distance(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
/** The strokes left after the eraser touched (x, y). */
export function erase(strokes, x, y, width) {
  const radius = Math.max(ERASER_MIN, width * 2.5);
  const hit = ({ p }) => { for (let i = 0; i < p.length; i += 3) { const j = Math.min(i + 3, p.length - 3); if (distance(x, y, p[i], p[i + 1], p[j], p[j + 1]) <= radius) return true; } return false; };
  const kept = strokes.filter((s) => !hit(s));
  return kept.length === strokes.length ? strokes : kept;
}

function drawStroke(ctx, { t, c, s, p }, scale, ink) {
  const { alpha, factor, cap } = LOOKS[t], color = rgba(c === "ink" ? ink : c, alpha), n = p.length / 3;
  const x = (i) => p[i * 3] * scale, y = (i) => p[i * 3 + 1] * scale;
  const width = (i) => Math.max(MIN_WIDTH, s * factor * scale * (t === "pen" ? 0.45 + 0.9 * p[i * 3 + 2] : 1));
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineCap = cap; ctx.lineJoin = "round";
  if (n === 1) { ctx.beginPath(); ctx.arc(x(0), y(0), width(0) / 2, 0, TAU); ctx.fill(); return; }
  if (t === "pen") {
    for (let i = 1; i < n; i++) { ctx.beginPath(); ctx.lineWidth = (width(i - 1) + width(i)) / 2; ctx.moveTo(x(i - 1), y(i - 1)); ctx.lineTo(x(i), y(i)); ctx.stroke(); }
    return;
  }
  // One path, so translucent ink does not darken where segments meet.
  ctx.beginPath(); ctx.lineWidth = width(0); ctx.moveTo(x(0), y(0));
  for (let i = 1; i < n; i++) ctx.quadraticCurveTo(x(i - 1), y(i - 1), (x(i - 1) + x(i)) / 2, (y(i - 1) + y(i)) / 2);
  ctx.lineTo(x(n - 1), y(n - 1)); ctx.stroke();
}
export function drawSketch(ctx, sketch, scale, ink) { for (const s of sketch.strokes) drawStroke(ctx, s, scale, ink); }
