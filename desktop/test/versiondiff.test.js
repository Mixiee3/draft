// What restoring a version would change, block by block.
import assert from "node:assert/strict";
import { test } from "node:test";
import { summaryOf, versionDiff } from "../src/core/versiondiff.js";

const p = (id, text, more = {}) => ({ type: "paragraph", attrs: { id, ...more }, content: text ? [{ type: "text", text }] : [] });
const doc = (content, more = {}) => ({ title: "Trip", content: { type: "doc", content }, appearance: { styleId: "paper", overrides: {} }, ...more });
const kinds = (d) => d.blocks.map((b) => [b.id, b.kind]);

test("the same document has no changes", () => {
  const d = versionDiff(doc([p("a", "one")]), doc([p("a", "one")]));
  assert.equal(d.empty, true);
  assert.equal(summaryOf(d), "No changes");
});

test("blocks are matched by id: edited, coming back and gone", () => {
  const d = versionDiff(doc([p("a", "one two"), p("gone", "x"), p("b", "same")]), doc([p("a", "one three"), p("b", "same"), p("back", "y")]));
  assert.deepEqual(kinds(d), [["a", "edited"], ["gone", "removed"], ["back", "added"]]);
  assert.deepEqual(d.blocks[0].words.map((w) => [w.kind, w.text]), [["same", "one "], ["del", "two"], ["add", "three"]]);
  assert.equal(summaryOf(d), "1 edited, 1 added, 1 removed");
});

test("a moved block is not reported as removed and added", () => {
  const d = versionDiff(doc([p("a", "1"), p("b", "2"), p("c", "3")]), doc([p("c", "3"), p("a", "1"), p("b", "2")]));
  assert.deepEqual(kinds(d), [["c", "moved"]]);
});

test("formatting is described, and list items are compared one by one", () => {
  const bold = { type: "paragraph", attrs: { id: "a", blockColor: "#fff" }, content: [{ type: "text", text: "one", marks: [{ type: "bold" }] }] };
  const item = (checked) => ({ type: "taskItem", attrs: { id: "t", checked }, content: [p("tp", "milk")] });
  const list = (i) => ({ type: "taskList", attrs: { id: "l" }, content: [i] });
  const d = versionDiff(doc([p("a", "one"), list(item(false))]), doc([bold, list(item(true))]));
  assert.deepEqual(d.blocks.map((b) => [b.type, b.kind, b.notes]), [["Text", "formatted", ["block color changed", "bold added"]], ["Task", "formatted", ["marked done"]]]);
});

test("title, look and attachments are part of it", () => {
  const image = { type: "image", attrs: { id: "i", assetId: "pic.png" } };
  const d = versionDiff(doc([]), doc([image], { title: "Old", appearance: { styleId: "ember", overrides: { accent: "#123456" }, cover: { assetId: "c.jpg" } } }));
  assert.deepEqual(d.title, ["Trip", "Old"]);
  assert.deepEqual(d.look, ["Style: Paper → Ember", "Colors or fonts changed", "Cover added"]);
  assert.deepEqual(d.assetsAdded, ["c.jpg", "pic.png"]);
  assert.equal(summaryOf(d), "title, 1 added, look, 2 attachments");
});
