// Editor commands on bare ProseMirror states: no window needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import { slashCommands, keyLabel, setMark, clearFormatting, markActive, commandById, COMMANDS } from "../src/editor/commands.js";
import { findInDoc, triggerAt } from "../src/editor/plugins.js";
import { markdownRules } from "../src/editor/inputrules.js";
import { schema } from "../src/editor/schema.js";
import { BlockSelection, leaveBlocks, stepBlocks } from "../src/editor/blockselection.js";
import * as T from "../src/editor/transforms.js";

const node = (type, ...content) => ({ type, content });
const p = (text) => (text ? { type: "paragraph", content: [{ type: "text", text }] } : { type: "paragraph" });
const list = (...items) => node("bulletList", ...items.map((i) => node("listItem", ...(Array.isArray(i) ? i : [p(i)]))));

/** Short form of a document: `ul(li(a) li(b)) a`. */
const NAMES = { paragraph: "p", heading: "h", bulletList: "ul", orderedList: "ol", taskList: "tl", toggleList: "gl", listItem: "li", taskItem: "li", toggleItem: "li", blockquote: "q", callout: "c", codeBlock: "code", horizontalRule: "hr" };
function brief(n) {
  if (n.isTextblock) return n.type.name === "paragraph" ? n.textContent || "_" : `${NAMES[n.type.name] ?? n.type.name}${n.attrs.level ?? ""}(${n.textContent})`;
  const inner = [];
  n.forEach((c) => inner.push(brief(c)));
  return n.type.name === "doc" ? inner.join(" ") : `${NAMES[n.type.name] ?? n.type.name}${inner.length ? `(${inner.join(" ")})` : ""}`;
}
function find(doc, text) {
  let at = null;
  doc.descendants((n, pos) => { if (at === null && n.isTextblock && n.textContent === text) at = pos + 1; });
  assert.notEqual(at, null, `no block “${text}”`);
  return at;
}
function state(blocks, from, to = from, side = "start") {
  const doc = schema.nodeFromJSON({ type: "doc", content: blocks });
  const size = side === "end" ? to.length : 0;
  return EditorState.create({ doc, selection: TextSelection.create(doc, find(doc, from) + (from === to ? size : 0), find(doc, to) + (from === to ? size : to.length)), plugins: [markdownRules()] });
}
function run(s, command) { let next = s; const ok = command(s, (tr) => { next = s.apply(tr); }); next.doc.check(); return { ok, s: next, doc: brief(next.doc) }; }

/** Types like a keyboard does: input rules first, else plain insertion. */
function typed(text, start = state([p("")], "")) {
  let s = start;
  const view = { get state() { return s; }, dispatch: (tr) => { s = s.apply(tr); }, composing: false };
  for (const c of text) {
    const { from, to } = s.selection;
    const rules = s.plugins[0];
    if (!rules.props.handleTextInput.call(rules, view, from, to, c)) s = s.apply(s.tr.insertText(c));
  }
  s.doc.check();
  return s;
}

test("Markdown typed at the start of a line becomes a block", () => {
  const cases = { "# a": "h1(a)", "### a": "h3(a)", "- a": "ul(li(a))", "* a": "ul(li(a))", "[] a": "tl(li(a))", "[ ] a": "tl(li(a))", "x a": "tl(li(a))", "+ a": "gl(li(a))", "1. a": "ol(li(a))", "> a": "q(a)", "```a": "code(a)", "#a": "#a" };
  for (const [text, expected] of Object.entries(cases)) assert.equal(brief(typed(text).doc), expected, text);
});

test("a checked box and a list start number are kept", () => {
  assert.equal(typed("[x] a").doc.firstChild.firstChild.attrs.checked, true);
  assert.equal(typed("4. a").doc.firstChild.attrs.start, 4);
});

test("separators replace the line and leave the cursor below", () => {
  for (const text of ["---", "=--", ".--", "..-"]) assert.equal(brief(typed(`${text}a`).doc), "hr a", text);
  assert.equal(typed("..-").doc.firstChild.attrs.variant, "dots");
  assert.equal(brief(typed("===a").doc), "pageBreak a");
});

test("inline Markdown becomes marks and typing after it is plain", () => {
  for (const [text, mark] of [["**a**", "bold"], ["*a*", "italic"], ["~~a~~", "strike"], ["`a`", "code"], ["==a==", "highlight"]]) {
    const { doc } = typed(`x${text === "`a`" ? " " : " "}${text}b`, state([p("")], ""));
    const marked = [];
    doc.descendants((n) => { if (n.isText && n.marks.length) marked.push([n.text, n.marks[0].type.name]); });
    assert.deepEqual(marked, [["a", mark]], text);
  }
});

test("a typed web address becomes a link without its final dot", () => {
  const { doc } = typed("see https://example.com/a. ok");
  let href = null;
  doc.descendants((n) => { href ??= n.marks.find((m) => m.type.name === "link")?.attrs.href ?? null; });
  assert.equal(href, "https://example.com/a");
});

test("Turn Into works from plain text, lists and quotes", () => {
  assert.equal(run(state([p("a")], "a"), T.setText("heading", { level: 2 })).doc, "h2(a)");
  assert.equal(run(state([list("a", "b", "c")], "b"), T.setText("heading", { level: 1 })).doc, "ul(li(a)) h1(b) ul(li(c))");
  assert.equal(run(state([p("a")], "a"), T.setWrapper("blockquote")).doc, "q(a)");
  assert.equal(run(state([node("blockquote", p("a"))], "a"), T.setText("paragraph")).doc, "a");
});

test("lists switch kind, and the same kind again removes the list", () => {
  assert.equal(run(state([p("a"), p("b")], "a", "b"), T.toggleList("bullet")).doc, "ul(li(a) li(b))");
  assert.equal(run(state([list("a")], "a"), T.toggleList("task")).doc, "tl(li(a))");
  assert.equal(run(state([list("a")], "a"), T.toggleList("bullet")).doc, "a");
});

test("Tab and Shift+Tab nest and lift list items with their children", () => {
  const nested = run(state([list("a", "b")], "b"), T.indent);
  assert.equal(nested.doc, "ul(li(a ul(li(b))))");
  assert.equal(run(nested.s, T.outdent).doc, "ul(li(a) li(b))");
});

test("Enter splits an item, and leaves the list on an empty one", () => {
  const split = run(state([list("ab")], "ab", "ab", "end"), T.enterInList);
  assert.equal(split.doc, "ul(li(ab) li(_))");
  assert.equal(run(split.s, T.enterInList).doc, "ul(li(ab)) _");
});

test("Backspace at the start of an item turns it into text", () => {
  assert.equal(run(state([list("a")], "a"), T.backspaceAtStart).doc, "a");
});

test("blocks move, duplicate and delete; list items stay in their list", () => {
  assert.equal(run(state([p("a"), p("b")], "b"), T.moveBlocks(-1)).doc, "b a");
  assert.equal(run(state([list("a", "b")], "a"), T.moveBlocks(1)).doc, "ul(li(b) li(a))");
  assert.equal(run(state([p("a"), p("b"), p("c")], "a"), T.moveToEdge(1)).doc, "b c a");
  assert.equal(run(state([p("a"), p("b")], "a"), T.duplicateBlocks).doc, "a a b");
  assert.equal(run(state([p("a"), p("b")], "a"), T.deleteBlocks).doc, "b");
  assert.equal(run(state([p("a")], "a"), T.deleteBlocks).doc, "_");
});

test("a dragged block lands at the chosen boundary", () => {
  const s = state([p("a"), p("b"), list("x", "y")], "a");
  assert.equal(run(s, T.dropBlock(0, 6)).doc, "b a ul(li(x) li(y))");
  assert.equal(run(s, T.dropBlock(3, 0)).doc, "b a ul(li(x) li(y))");
  const y = find(s.doc, "y") - 2;
  assert.equal(run(s, T.dropBlock(y, 7)).doc, "a b ul(li(y) li(x))");
  assert.equal(run(s, T.dropBlock(y, 0)).doc, "ul(li(y)) a b ul(li(x))");
  assert.equal(run(s, T.dropBlock(0, 3)).doc, "a b ul(li(x) li(y))");
});

test("a duplicate gets its own block ids", () => {
  const { s } = run(state([{ ...p("a"), attrs: { id: "b_1" } }], "a"), T.duplicateBlocks);
  assert.notEqual(s.doc.child(0).attrs.id, s.doc.child(1).attrs.id);
});

test("block attributes change only the current block", () => {
  const { s } = run(state([p("a"), p("b")], "a"), T.setBlockAttrs({ blockColor: "#f5cfa0", decoration: "glow" }));
  assert.equal(s.doc.child(0).attrs.decoration, "glow");
  assert.equal(s.doc.child(1).attrs.decoration, null);
});

test("inserting a block replaces an empty line and keeps text", () => {
  const hr = () => schema.nodes.horizontalRule.create();
  assert.equal(run(state([p("")], ""), T.insertBlock(hr())).doc, "hr _");
  assert.equal(run(state([p("a"), p("b")], "a"), T.insertBlock(hr())).doc, "a hr b");
});

test("tables grow, shrink and disappear", () => {
  const cell = (t) => ({ type: "tableCell", ...(t ? { content: [{ type: "text", text: t }] } : {}) });
  const table = () => state([node("table", node("tableRow", cell("a"), cell("b")), node("tableRow", cell("c"), cell("d")))], "a");
  const shape = (s) => { const t = s.doc.firstChild; return t.type.name === "table" ? `${t.childCount}x${t.firstChild.childCount}` : t.type.name; };
  const shapes = { rowAbove: "3x2", rowBelow: "3x2", colLeft: "2x3", colRight: "2x3", deleteRow: "1x2", deleteCol: "2x1", deleteTable: "paragraph" };
  for (const [what, expected] of Object.entries(shapes)) assert.equal(shape(run(table(), T.tableEdit(what)).s), expected, what);
  const next = run(table(), T.nextCell(1)).s;
  assert.equal(next.selection.$from.parent.textContent, "b");
});

test("Tab in the last table cell adds a row", () => {
  const cell = (t) => ({ type: "tableCell", content: [{ type: "text", text: t }] });
  const { s } = run(state([node("table", node("tableRow", cell("a"), cell("b")))], "b"), T.nextCell(1));
  assert.equal(s.doc.firstChild.childCount, 2);
});

test("marks are set, read and cleared", () => {
  const s = state([p("abc")], "abc");
  const selected = s.apply(s.tr.setSelection(TextSelection.create(s.doc, 1, 4)));
  const linked = run(selected, setMark("link", { href: "https://a.b" })).s;
  assert.equal(markActive(linked, "link"), true);
  const clear = run(linked, clearFormatting).s;
  assert.equal(markActive(clear, "link"), false);
});

test("slash commands match titles and keywords, and every command can be found", () => {
  assert.equal(slashCommands("call")[0].id, "block.callout");
  assert.ok(slashCommands("h2").some((c) => c.id === "block.subtitle"));
  assert.ok(COMMANDS.every((c) => commandById(c.id) === c && c.title && c.icon));
  assert.equal(keyLabel("Mod-Shift-b"), "Ctrl+Shift+B");
});

test("typing menus open after a space only, never in code", () => {
  assert.equal(triggerAt(state([p("a /call")], "a /call", "a /call", "end")).query, "call");
  assert.equal(triggerAt(state([p("and/or")], "and/or", "and/or", "end")), null);
  assert.equal(triggerAt(state([p("see [[Wel")], "see [[Wel", "see [[Wel", "end")).kind, "doc");
  assert.equal(triggerAt(state([node("codeBlock", { type: "text", text: "/a" })], "/a", "/a", "end")), null);
});

test("Find ignores case and accents and reports exact positions", () => {
  const doc = schema.nodeFromJSON({ type: "doc", content: [p("Čaj a čaj")] });
  assert.deepEqual(findInDoc(doc, "caj"), [{ from: 1, to: 4 }, { from: 7, to: 10 }]);
});

test("a selected atom counts as the current block", () => {
  const doc = schema.nodeFromJSON({ type: "doc", content: [p("a"), { type: "horizontalRule" }] });
  const s = EditorState.create({ doc, selection: NodeSelection.create(doc, 3) });
  assert.equal(T.currentBlock(s.selection).node.type.name, "horizontalRule");
});

/* ---------- Whole selected blocks ---------- */

const selectBlocks = (s, a, b = a) => s.apply(s.tr.setSelection(new BlockSelection(s.doc, a, b)));
const chosen = (s) => { const out = []; s.selection.$from.parent.forEach((n, _o, i) => { if (i >= s.selection.$from.index() && i < s.selection.$to.index()) out.push(brief(n)); }); return out.join(" "); };
const steps = (s, ...moves) => moves.reduce((now, [dir, extend]) => run(now, stepBlocks(dir, extend)).s, s);

test("blocks are stepped through one by one, list items included", () => {
  const s = selectBlocks(state([p("a"), list("b", ["c"].map(p).concat([list("d")])), p("e")], "a"), 0);
  const seen = [s];
  for (let i = 0; i < 5; i++) seen.push(steps(seen.at(-1), [1]));
  assert.deepEqual(seen.map(chosen), ["a", "li(b)", "li(c ul(li(d)))", "li(d)", "e", "e"]);
  assert.equal(chosen(steps(seen[4], [-1], [-1], [-1], [-1], [-1])), "a");
});

test("Shift extends over siblings and leaves a list as a whole", () => {
  const s = selectBlocks(state([p("a"), p("b"), list("c", "d"), p("e")], "a"), 0);
  assert.equal(chosen(steps(s, [1, true])), "a b");
  assert.equal(chosen(steps(s, [1, true], [-1, true])), "a");
  const inList = selectBlocks(s, find(s.doc, "d") - 2);
  assert.equal(chosen(inList), "li(d)");
  assert.equal(chosen(steps(inList, [1, true])), "ul(li(c) li(d))");
  assert.equal(chosen(steps(inList, [1, true], [1, true])), "ul(li(c) li(d)) e");
});

test("commands act on every selected block and keep the selection", () => {
  const three = state([p("a"), p("b"), p("c"), p("d")], "a"), s = selectBlocks(three, 0, 3);
  assert.equal(run(s, T.deleteBlocks).doc, "c d");
  assert.equal(run(s, T.duplicateBlocks).doc, "a b a b c d");
  const moved = run(s, T.moveBlocks(1));
  assert.equal(moved.doc, "c a b d");
  assert.equal(chosen(moved.s), "a b");
  assert.equal(run(s, T.setText("heading", { level: 2 })).doc, "h2(a) h2(b) c d");
  assert.equal(run(s, T.toggleList("bullet")).doc, "ul(li(a) li(b)) c d");
  const colored = run(s, T.setBlockAttrs({ blockColor: "#ffffff" })).s;
  assert.equal(colored.doc.child(1).attrs.blockColor, "#ffffff");
  assert.equal(chosen(colored), "a b");
  assert.equal(run(selectBlocks(three, 0, 9), T.deleteBlocks).doc, "_");
});

test("the selection survives edits elsewhere and returns to text", () => {
  const s = selectBlocks(state([p("a"), p("b"), p("c")], "a"), 3, 6);
  assert.equal(chosen(s.apply(s.tr.insertText("xx", 1))), "b c");
  assert.ok(!(s.apply(s.tr.delete(3, 6)).selection instanceof BlockSelection));
  const back = run(s, leaveBlocks).s;
  assert.equal(back.selection.$head.parent.textContent, "c");
  const saved = s.selection.getBookmark().map(s.tr.insertText("xx", 1).mapping);
  assert.equal(saved.anchor, 5);
  assert.ok(s.selection.eq(BlockSelection.fromJSON(s.doc, s.selection.toJSON())));
});
