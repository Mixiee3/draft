import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { EditorState, TextSelection } from "prosemirror-state";
import { splitBlock } from "prosemirror-commands";
import { splitListItem } from "prosemirror-schema-list";
import { history, undo } from "prosemirror-history";
import { schema, blockTypes } from "../src/editor/schema.js";
import { draftToPM, pmToDraft, canonical, semanticNormalize } from "../src/editor/adapter.js";
import { bigDoc, showcaseDoc, kitchenSink } from "./fixtures/documents.js";
import { idsPlugin } from "../src/editor/ids.js";

const here = dirname(fileURLToPath(import.meta.url));
// Copies of the Mac app's fixture vaults.
const repoFixtures = join(here, "fixtures/vaults");

function repoDocs() {
  if (!existsSync(repoFixtures)) return [];
  const out = [];
  for (const v of readdirSync(repoFixtures)) {
    const dir = join(repoFixtures, v, "docs");
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) out.push({ name: `${v}/${f}`, content: JSON.parse(readFileSync(join(dir, f), "utf8")).content });
  }
  return out;
}

function allIds(pmDoc) {
  const ids = [];
  pmDoc.descendants((n) => { if (blockTypes.has(n.type.name)) ids.push(n.attrs.id); });
  return ids;
}

function editorState(draft) {
  return EditorState.create({ doc: draftToPM(draft), plugins: [history(), idsPlugin()] });
}

function run(state, command) {
  let next = state;
  const ok = command(state, (tr) => { next = state.apply(tr); });
  assert.ok(ok, "command applied");
  return next;
}

function posInText(doc, text) {
  let found = null;
  doc.descendants((n, pos) => {
    if (found == null && n.isText && n.text.includes(text)) found = pos + n.text.indexOf(text);
  });
  assert.notEqual(found, null, `text "${text}" in doc`);
  return found;
}

const generated = [
  { name: "kitchen sink (every node, mark and preservation case)", content: kitchenSink() },
  { name: "showcase (port of showcaseDoc)", content: showcaseDoc() },
  { name: "bigDoc(2000)", content: bigDoc(2000) },
];

for (const { name, content } of generated) {
  test(`round-trip is byte-identical (canonical JSON): ${name}`, () => {
    const back = pmToDraft(draftToPM(content));
    assert.equal(canonical(back), canonical(content));
  });
}

// Repo fixtures: byte-identical, except for the one normalisation found in v0/d_old.json:
// a text node with `"marks": []`. ProseMirror drops empty mark arrays. That carries no information,
// so the proposed canonical writer (audit doc 04, H10) should omit empty `marks` on every platform.
for (const { name, content } of repoDocs()) {
  test(`round-trip of repo fixture ${name}: identical, or differs only by an empty marks array`, () => {
    const back = pmToDraft(draftToPM(content));
    if (canonical(back) === canonical(content)) return;
    const onlyEmptyMarks = canonical(back) === canonical(content).replaceAll('{"marks":[],', "{");
    assert.ok(onlyEmptyMarks, `unexpected difference in ${name}`);
    assert.equal(canonical(semanticNormalize(back)), canonical(semanticNormalize(content)));
  });
}

test("repo fixtures were found (read-only)", () => {
  assert.ok(repoDocs().length >= 5, "Tests/Fixtures/vaults/*/docs/*.json from the draft clone");
});

test("unknown node, unknown mark and unknown attributes survive an edit elsewhere", () => {
  const src = kitchenSink();
  let state = editorState(src);
  state = state.apply(state.tr.insertText("!", posInText(state.doc, "End.") + 4));
  const back = pmToDraft(state.doc);
  const s = canonical(back);
  for (const needle of ['"type":"timeline"', '"type":"mention"', '"type":"sparkle"', '"mystery":"keep me"', '"futureAttr"', '"target":"_blank"', '"decoration":null']) {
    assert.ok(s.includes(needle), `kept ${needle}`);
  }
  assert.ok(s.includes('"text":"End.!"'));
});

test("typing changes only the edited block; every id is kept", () => {
  const src = bigDoc(500);
  let state = editorState(src);
  const before = pmToDraft(state.doc).content;
  state = state.apply(state.tr.insertText("xyz", posInText(state.doc, "Paragraph 101:")));
  const after = pmToDraft(state.doc).content;
  assert.equal(after.length, before.length);
  const changed = after.filter((b, i) => canonical(b) !== canonical(before[i]));
  assert.equal(changed.length, 1);
  assert.deepEqual(allIds(state.doc), allIds(draftToPM(src)));
});

test("Enter in a paragraph: the upper half keeps its id, the new block gets a fresh unique one", () => {
  let state = editorState(bigDoc(50));
  const pos = posInText(state.doc, "Paragraph 1:") + 5;
  const originalId = state.doc.resolve(pos).parent.attrs.id;
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));
  state = run(state, splitBlock);
  const ids = allIds(state.doc);
  assert.equal(new Set(ids).size, ids.length, "ids unique after split");
  const upper = state.doc.resolve(pos).parent;
  assert.equal(upper.attrs.id, originalId);
});

test("Enter in a list item keeps list item and paragraph ids unique", () => {
  let state = editorState(bigDoc(50));
  const pos = posInText(state.doc, "Bullet 4.1") + 6;
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));
  state = run(state, splitListItem(schema.nodes.listItem));
  const ids = allIds(state.doc);
  assert.equal(new Set(ids).size, ids.length);
});

test("pasting a copy of an existing block gives the copy a new id; the original keeps its own", () => {
  let state = editorState(bigDoc(50));
  const first = state.doc.child(1);
  const originalId = first.attrs.id;
  state = state.apply(state.tr.insert(state.doc.content.size, first));
  const ids = allIds(state.doc);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(state.doc.child(1).attrs.id, originalId);
  assert.notEqual(state.doc.lastChild.attrs.id, originalId);
});

test("undo after Enter restores the original document exactly", () => {
  const src = bigDoc(50);
  let state = editorState(src);
  const pos = posInText(state.doc, "Paragraph 2:") + 5;
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));
  state = run(state, splitBlock);
  state = run(state, undo);
  assert.equal(canonical(pmToDraft(state.doc)), canonical(src));
});

test("semantic normaliser treats ProseMirror's harmless normalisations as equal", () => {
  const a = { type: "doc", content: [{ type: "paragraph", attrs: { id: "b1" }, content: [
    { type: "text", text: "Hel", marks: [] }, { type: "text", text: "lo" },
    { type: "text", text: "x", marks: [{ type: "italic" }, { type: "bold" }] }] }] };
  const back = pmToDraft(draftToPM(a));
  assert.notEqual(canonical(back), canonical(a), "these inputs are normalised by ProseMirror");
  assert.equal(canonical(semanticNormalize(back)), canonical(semanticNormalize(a)));
});

test("20,000-block note: round-trip is byte-identical, with load and save times", () => {
  const src = bigDoc(20000);
  let t0 = performance.now();
  const pm = draftToPM(src);
  const loadMs = performance.now() - t0;
  t0 = performance.now();
  const back = pmToDraft(pm);
  const saveMs = performance.now() - t0;
  assert.equal(canonical(back), canonical(src));
  console.log(`# 20k blocks: ${pm.content.childCount} top-level, ${allIds(pm).length} ids; draftToPM ${loadMs.toFixed(1)} ms, pmToDraft ${saveMs.toFixed(1)} ms`);
});
