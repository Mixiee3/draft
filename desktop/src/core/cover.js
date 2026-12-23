// Which part of a picture a cover shows (Model.swift, `CoverCrop`). A crop is in fractions of the picture; ratios are width / height.
export const RATIOS = [
  { id: "original", label: "Original", value: null }, { id: "16:9", label: "16:9", value: 16 / 9 }, { id: "2:1", label: "2:1", value: 2 },
  { id: "3:1", label: "3:1", value: 3 }, { id: "4:3", label: "4:3", value: 4 / 3 }, { id: "free", label: "Free", value: null },
];
export const DEFAULT_RATIO = "3:1";
const SMALLEST = 0.05;
const between = (n, low, high) => Math.min(high, Math.max(low, n));

export const ratioValue = (id) => RATIOS.find((r) => r.id === id)?.value ?? null;

/** Keeps the crop inside the picture and large enough to grab. */
export function clampedCrop({ x, y, w, h }) {
  const width = between(w, SMALLEST, 1), height = between(h, SMALLEST, 1);
  return { x: between(x, 0, 1 - width), y: between(y, 0, 1 - height), w: width, h: height };
}

/** The largest crop of a ratio that fits the picture, as near to (cx, cy) as possible. */
export function fittedCrop(ratio, aspect, cx = 0.5, cy = 0.5) {
  if (!ratio || !(aspect > 0)) return { x: 0, y: 0, w: 1, h: 1 };
  const tall = aspect / ratio, w = tall > 1 ? ratio / aspect : 1, h = Math.min(1, tall);
  return clampedCrop({ x: cx - w / 2, y: cy - h / 2, w, h });
}

/** What is really shown: the stored crop, or a 3:1 band around the focal point. */
export const effectiveCrop = (cover, aspect) => (cover.crop ? clampedCrop(cover.crop) : fittedCrop(ratioValue(DEFAULT_RATIO), aspect, 0.5, cover.focalY ?? 0.5));
export const aspectOf = (crop, aspect) => (crop.w * aspect) / Math.max(0.0001, crop.h);
