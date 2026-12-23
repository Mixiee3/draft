// Covers, gradients, effect presets and what comes from the web.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEffect } from "../src/core/agents/edits.js";
import { aspectOf, clampedCrop, effectiveCrop, fittedCrop, RATIOS, ratioValue } from "../src/core/cover.js";
import { BLOCK_PRESETS, PRESET_GROUPS, TEXT_PRESETS } from "../src/core/effectpresets.js";
import { effectAdjusted, effectColors, effectCss } from "../src/core/effects.js";
import { contrast } from "../src/core/color.js";
import { imagesFrom, imageSearchURL, imageTip, previewFrom, soleURL } from "../src/core/online.js";
import { addStop, moveStop, updateStop } from "../src/core/styles.js";

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const COLORS = { accent: "#5b6cf0", text: "#252521", page: "#fffdf8" };

test("a cover shows a 3:1 band around its focal point until it is cropped", () => {
  const c = effectiveCrop({ focalY: 0.5 }, 1.5);
  close(c.w, 1); close(c.h, 0.5); close(c.y, 0.25);
  close(aspectOf(c, 1.5), 3);
  assert.equal(effectiveCrop({ focalY: 1 }, 1.5).y, 0.5, "stays inside the picture");
  assert.deepEqual(effectiveCrop({ focalY: 0.5, crop: { x: 0.9, y: 0, w: 0.5, h: 0.01 } }, 1), { x: 0.5, y: 0, w: 0.5, h: 0.05 });
});
test("a wide picture is cropped at its sides, and Original and Free take all of it", () => {
  const c = fittedCrop(4 / 3, 4);
  close(c.h, 1); close(aspectOf(c, 4), 4 / 3); close(c.x, (1 - c.w) / 2);
  assert.deepEqual(fittedCrop(ratioValue("original"), 2), { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(RATIOS.map((r) => r.id), ["original", "16:9", "2:1", "3:1", "4:3", "free"]);
  assert.deepEqual(clampedCrop({ x: -1, y: 2, w: 0.5, h: 0.5 }), { x: 0, y: 0.5, w: 0.5, h: 0.5 });
});
test("a colour moves along the gradient while the positions stay", () => {
  const b = { kind: "gradient", stops: [{ color: "#111111", at: 0, opacity: 0.5 }, { color: "#222222", at: 0.3 }, { color: "#333333", at: 1 }] };
  assert.deepEqual(moveStop(b, 0, 1).stops, [{ color: "#222222", at: 0 }, { color: "#111111", at: 0.3, opacity: 0.5 }, { color: "#333333", at: 1 }]);
  assert.equal(moveStop(b, 0, -1), b); assert.equal(moveStop(b, 2, 1), b);
  assert.equal(updateStop(b, 1, { opacity: 0.25 }).stops[1].opacity, 0.25);
  let full = b;
  for (let i = 0; i < 9; i++) full = addStop(full);
  assert.equal(full.stops.length, 8);
});
test("every preset is an effect the editor knows, in a known group", () => {
  const all = Object.entries(TEXT_PRESETS).flatMap(([kind, list]) => list.map((p) => ({ kind, ...p })));
  assert.equal(all.length, 8 + 7 + 6 + 6 + 5 + 8 + 30 + 16);
  for (const p of all) { assert.equal(parseEffect(p.value)?.kind, p.kind, p.name); assert.ok(PRESET_GROUPS.includes(p.group), p.name); }
  assert.equal(BLOCK_PRESETS.length, 19);
  assert.equal(new Set([...all, ...BLOCK_PRESETS].map((p) => p.id)).size, all.length + 19);
  for (const p of BLOCK_PRESETS) assert.ok(["gradient", "glass", "glow", "accent", "focus"].includes(p.decoration) && (p.tint === null || /^#[0-9a-f]{6}$/.test(p.tint)), p.name);
});
test("letters filled with a colour stay readable, and a changed colour is reported", () => {
  const pale = { kind: "gradient", stops: "#ffff99,#99ffff" };
  for (const c of effectColors(pale, COLORS)) assert.ok(contrast(c, COLORS.page) >= 4.5);
  assert.equal(effectAdjusted(pale, COLORS.page), true);
  assert.equal(effectAdjusted({ kind: "accent", color: "#1a237e" }, COLORS.page), false);
  assert.equal(effectAdjusted({ kind: "glow", color: "#ffff99" }, COLORS.page), false, "a glow does not fill the letters");
});
test("simplified effects are one still colour without decoration", () => {
  const plain = { ...COLORS, plain: true };
  for (const kind of ["glow", "shadow", "outline", "lift", "emboss"]) assert.equal(effectCss({ kind }, plain), "");
  for (const a of [{ kind: "gradient" }, { kind: "spectrum", speed: "fast" }, { kind: "accent" }]) assert.match(effectCss(a, plain), /^color:#[0-9a-f]{6}$/);
});
test("images are searched at Openverse and only https ones are taken", () => {
  const url = new URL(imageSearchURL("  red & blue "));
  assert.equal(url.origin + url.pathname, "https://api.openverse.org/v1/images/");
  assert.deepEqual(Object.fromEntries(url.searchParams), { q: "red & blue", page_size: "18", mature: "false" });
  assert.equal(imageSearchURL("  "), null);
  const found = imagesFrom({ results: [{ id: "a", url: "https://x.org/a.jpg", title: "Hill", creator: "Kim", license: "by" }, { id: "b", url: "http://x.org/b.jpg" }, { id: "c", url: 7 }, null] });
  assert.deepEqual(found, [{ id: "a", url: "https://x.org/a.jpg", thumbnail: "https://x.org/a.jpg", title: "Hill", creator: "Kim", license: "by" }]);
  assert.equal(imageTip(found[0]), "Hill · by Kim · CC BY");
  assert.throws(() => imagesFrom({ detail: "slow down" }), /answer/);
});
test("a link preview needs one web address on its own", () => {
  assert.equal(soleURL(" https://example.com/a?b=c \n"), "https://example.com/a?b=c");
  for (const no of ["see https://example.com", "ftp://example.com", "example.com", "https://", "javascript:alert(1)", ""]) assert.equal(soleURL(no), null, no);
});
test("a page's own title and summary are read, whatever the order of its attributes", () => {
  const url = "https://www.example.com/post";
  assert.deepEqual(previewFrom(`<title>Plain</title><meta property="og:title" content="Tea &amp; &quot;milk&quot;"><meta content='Why it works' name='description'><meta property="og:site_name" content="The Pot">`, url), { url, title: 'Tea & "milk"', summary: "Why it works", site: "The Pot" });
  assert.deepEqual(previewFrom("<TITLE lang=en>\n One\n</TITLE>", url), { url, title: "One", summary: null, site: "example.com" });
  assert.deepEqual(previewFrom("nothing here", url), { url, title: "example.com", summary: null, site: "example.com" });
  assert.equal(previewFrom(`<title>${"x".repeat(500)}</title>`, url).title.length, 200);
});
