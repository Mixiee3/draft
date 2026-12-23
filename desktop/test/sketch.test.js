// Sketch vectors, templates and shared document helpers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { findBlock, updateBlock } from "../src/core/blocks.js";
import { uniquePaths } from "../src/core/markdown.js";
import { drawSketch, erase, roundedStroke, sketchOf, withPoint } from "../src/core/sketch.js";
import { BUILT_IN_TEMPLATES, builtInTemplate, ownTemplates, templateBlocks } from "../src/core/templates.js";

const stroke = (p, more) => ({ t: "pen", c: "ink", s: 3, p, ...more });

test("damaged sketches never reach the canvas", () => {
  assert.equal(sketchOf(null), null);
  assert.equal(sketchOf([]), null);
  const s = sketchOf({ w: -1, strokes: [stroke([1, 2, 0.5], { t: "laser", c: "red;x" }), stroke([1]), stroke(["a", 1, 2]), null] });
  assert.deepEqual(s, { w: 800, h: 500, strokes: [stroke([1, 2, 0.5])] });
});

test("points are rounded and jitter is dropped", () => {
  assert.deepEqual(roundedStroke(stroke([1.26, 2.04, 0.55])).p, [1.3, 2, 0.6]);
  const p = withPoint([], 1, 1, 0.5);
  assert.equal(withPoint(p, 1.2, 1.2, 0.5), p);
  assert.deepEqual(withPoint(p, 5, 1, 1), [1, 1, 0.5, 5, 1, 1]);
});

test("the eraser removes strokes it touches between their points", () => {
  const strokes = [stroke([0, 0, 0.5, 100, 0, 0.5]), stroke([0, 80, 0.5])];
  assert.deepEqual(erase(strokes, 50, 5, 3), [strokes[1]]);
  assert.equal(erase(strokes, 50, 40, 3), strokes);
});

test("drawing scales points and widths", () => {
  const calls = [], log = (name) => (...a) => calls.push([name, ...a]);
  const ctx = Object.assign(Object.fromEntries(["beginPath", "moveTo", "lineTo", "stroke", "fill", "arc", "quadraticCurveTo"].map((n) => [n, log(n)])), {});
  drawSketch(ctx, { strokes: [stroke([1, 1, 0.5]), stroke([0, 0, 0.5, 10, 0, 0.5]), stroke([0, 0, 0.5, 10, 0, 0.5], { t: "highlighter", c: "#ff0000" })] }, 2, "#112233");
  assert.ok(calls.some((c) => c[0] === "arc" && c[1] === 2));
  assert.ok(calls.some((c) => c[0] === "lineTo" && c[1] === 20));
  assert.equal(ctx.lineWidth, 24);
  assert.equal(ctx.lineCap, "square");
});

test("built-in templates become blocks with fresh ids", () => {
  assert.equal(BUILT_IN_TEMPLATES.length, 5);
  const kinds = templateBlocks(builtInTemplate("tpl_brief")).map((b) => b.type);
  assert.ok(["heading", "bulletList", "table"].every((k) => kinds.includes(k)), kinds.join());
  const plan = templateBlocks(builtInTemplate("tpl_daily"));
  assert.equal(plan.find((b) => b.type === "taskList").content.length, 3);
  assert.notEqual(plan[0].attrs.id, templateBlocks(builtInTemplate("tpl_daily"))[0].attrs.id);
  assert.equal(builtInTemplate("nope"), null);
  assert.deepEqual(ownTemplates({ docs: { a: { id: "a", template: "Work" }, b: { id: "b" }, c: { id: "c", template: "x", deletedAt: 1 } } }).map((m) => m.id), ["a"]);
});

test("a block is found and replaced by id", () => {
  const root = { type: "doc", content: [{ type: "bulletList", attrs: { id: "l" }, content: [{ type: "listItem", attrs: { id: "i" } }] }] };
  assert.equal(findBlock(root, "i").type, "listItem");
  assert.equal(findBlock(root, "x"), null);
  assert.equal(updateBlock(root, "i", (n) => ({ ...n, attrs: { id: "i", k: 1 } })).content[0].content[0].attrs.k, 1);
  assert.equal(updateBlock(root, "x", (n) => n), null);
});

test("exported pages never share a file name", () => {
  assert.deepEqual([...uniquePaths([["1", "A"], ["2", "a"], ["3", "Index"], ["4", "x", "F/1"]], ".html", ["index.html"]).values()], ["A.html", "a 2.html", "Index 2.html", "F-1/x.html"]);
});
