// Agent proposals: the rules, every kind of edit, the files, and the MCP server as an agent starts it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { after, test } from "node:test";
import { AgentError, allowed, changesLibrary, isDestructive, makeProposal, parseBackdrop, parseEffect, parseStyle, permissionOf, validateEdit } from "../src/core/agents/edits.js";
import { checkFile } from "../src/core/agents/files.js";
import { AgentStore, libraryRevision, revisionOf } from "../src/core/agents/store.js";
import { nodeText, walk } from "../src/core/blocks.js";
import { starterCollection } from "../src/core/collections.js";
import { emptyDoc, emptyLibrary } from "../src/core/model.js";
import { rank, terms } from "../src/core/rank.js";
import { Vault } from "../src/core/vault.js";
import { changeNote } from "../src/editor/agentedits.js";

const dirs = [];
const temp = () => { const d = mkdtempSync(path.join(os.tmpdir(), "draft-agents-")); dirs.push(d); return d; };
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const REV = "a".repeat(64), OPTIONS = { today: "2026-03-10" };
const p = (id, text, marks) => ({ type: "paragraph", attrs: { id }, ...(text ? { content: [{ type: "text", text, ...(marks ? { marks } : {}) }] } : {}) });
const item = (id, text, ...more) => ({ type: "listItem", attrs: { id }, content: [p(`${id}p`, text), ...more] });
const list = (id, ...content) => ({ type: "bulletList", attrs: { id }, content });
const task = (id, text) => ({ type: "taskItem", attrs: { id, checked: false }, content: [p(`${id}p`, text)] });
const cell = (id, text) => ({ type: "tableCell", attrs: { id }, content: [{ type: "text", text }] });
const table = { type: "table", attrs: { id: "t" }, content: [["a", "b"], ["c", "d"]].map((r, i) => ({ type: "tableRow", attrs: { id: `r${i}` }, content: r.map((x) => cell(`c${x}`, x)) })) };
const doc = (...content) => ({ ...emptyDoc({ id: "d_one", title: "One" }), content: { type: "doc", content } });
const edit = (d, ...edits) => changeNote(d, edits.map(([action, blockId, more]) => ({ action, blockId, ...more })), OPTIONS).content.content;
const kinds = (blocks) => blocks.map((b) => b.type), texts = (blocks) => blocks.map(nodeText);
const refused = (run, why) => assert.throws(run, (e) => e instanceof AgentError && why.test(e.message));
const proposal = (edits, more) => makeProposal({ documentId: "d_one", instruction: "Do it", expectedRevision: REV, edits, ...more });

/* ---------- Rules ---------- */

test("edits with wrong values are refused", () => {
  for (const e of [{ action: "nope", blockId: "b" }, { action: "constructor", blockId: "b" }, { action: "bold", blockId: "b" }, { action: "bold", blockId: "../b", text: "x" }, { action: "block_color", blockId: "b", value: "red" }, { action: "link", blockId: "b", text: "x", value: "javascript:alert(1)" }, { action: "move_block", blockId: "b", target: "b" }, { action: "insert_separator", blockId: "b", value: "sparkle" }, { action: "task_due", blockId: "b", value: "2026-02-31" }, { action: "add_tag", blockId: "b", value: "tag" }, { action: "insert_image", blockId: "b", value: "relative.png" }, { action: "heading", blockId: "b", value: 1 }, { action: "rename_document", blockId: "b", expectedText: "two\nlines" }, { action: "create_folder", blockId: "new", expectedText: "a/b" }]) assert.throws(() => validateEdit(e), AgentError, JSON.stringify(e));
  assert.doesNotThrow(() => validateEdit({ action: "insert_separator", blockId: "b", value: "wave" }));
});
test("changes to the library, whole notes and styles stand alone", () => {
  const bold = { action: "bold", blockId: "b", text: "x" };
  refused(() => proposal([{ action: "document_style", blockId: "d_one", value: "ember" }, bold]), /own proposal/);
  refused(() => proposal([{ action: "document_style", blockId: "b", value: "ember" }]), /target the document/);
  refused(() => proposal([{ action: "append", blockId: "new", text: "x" }], { documentId: "new" }), /Only create_document/);
  refused(() => proposal([bold, { action: "collection_add_item", blockId: "c" }]), /Collection changes/);
  refused(() => makeProposal({ documentId: "multi", instruction: "x", parts: [{ documentId: "a", expectedRevision: REV, edits: [bold] }, { documentId: "a", expectedRevision: REV, edits: [bold] }] }), /appear once/);
  assert.ok(isDestructive(proposal([{ action: "delete_block", blockId: "b" }])) && !isDestructive(proposal([bold])));
  assert.ok(changesLibrary(proposal([{ action: "rename_document", blockId: "d_one", expectedText: "Two" }])));
});
test("an unknown agent may read and propose but not destroy; destroying also needs propose", () => {
  assert.deepEqual(permissionOf({}, "x"), { read: true, propose: true, destructive: false });
  assert.deepEqual(permissionOf({ agentPermissions: {} }, "constructor"), { read: true, propose: true, destructive: false });
  assert.equal(allowed({ propose: false, destructive: true }, "destructive"), false);
});
test("effects, backdrops and styles are read strictly", () => {
  assert.deepEqual(parseEffect("glow?color=#FF4FD8&intensity=0.7"), { kind: "glow", color: "#ff4fd8", intensity: 0.7 });
  assert.equal(parseEffect("spectrum:aurora:slow:forward").palette, "aurora");
  for (const bad of ["glow?color=red", "glow?x=1", "spectrum:no", "spectrum:aurora:slow:forward:x", "sparkle", "gradient?stops=#ffffff"]) assert.equal(parseEffect(bad), null, bad);
  assert.equal(parseBackdrop('{"stops":[{"color":"#ffffff","at":0},{"color":"#eeeeee","at":1}]}').kind, "gradient");
  refused(() => parseBackdrop('{"stops":[{"color":"#ffffff","at":0},{"color":"#000000","at":1}]}'), /jump/);
  refused(() => parseStyle('{"textColor":"#eeeeee","pageColor":"#ffffff"}'), /4.5:1/);
  assert.equal(parseStyle('{"font":"mono"}').tokens.font, "mono");
});

/* ---------- Text ---------- */

test("formats a phrase that occurs exactly once", () => {
  const [b] = edit(doc(p("a", "one two three")), ["bold", "a", { text: "two" }]);
  assert.deepEqual(b.content.map((t) => [t.text, !!t.marks]), [["one ", false], ["two", true], [" three", false]]);
  assert.equal(b.attrs.id, "a");
  refused(() => edit(doc(p("a", "no no")), ["bold", "a", { text: "no" }]), /exactly once/);
  refused(() => edit(doc(p("a", "aaa")), ["bold", "a", { text: "aa" }]), /exactly once/);
  refused(() => edit(doc(p("a", "x")), ["bold", "zz", { text: "x" }]), /missing/);
});
test("every inline action leaves the text alone", () => {
  for (const [action, value] of [["italic"], ["underline"], ["strike"], ["code"], ["highlight", "#fff3a3"], ["text_color", "#112233"], ["text_effect", "glow"], ["link", "https://example.org"], ["link_note", "d_two"]]) {
    const [b] = edit(doc(p("a", "say this now")), [action, "a", { text: "this", ...(value ? { value } : {}) }]);
    assert.equal(nodeText(b), "say this now", action);
    assert.equal(b.content[1].marks.length, 1, action);
  }
  const linked = doc(p("a", "x", [{ type: "link", attrs: { href: "https://example.org" } }]));
  assert.equal(edit(linked, ["unlink", "a", { text: "x" }])[0].content[0].marks, undefined);
});
test("replaces text only when it is still what the agent read", () => {
  assert.equal(nodeText(edit(doc(p("a", "old")), ["replace_text", "a", { text: "**new** one", expectedText: "old" }])[0]), "new one");
  refused(() => edit(doc(p("a", "other")), ["replace_text", "a", { text: "new", expectedText: "old" }]), /changed/);
});
test("adds and removes tags once", () => {
  const d = doc(p("a", "read #book now"));
  assert.equal(nodeText(edit(d, ["add_tag", "a", { value: "#Book" }])[0]), "read #book now");
  assert.equal(nodeText(edit(d, ["add_tag", "a", { value: "#new" }])[0]), "read #book now #new");
  assert.equal(nodeText(edit(d, ["remove_tag", "a", { value: "#book" }])[0]), "read now");
  assert.equal(nodeText(edit(doc(p("a", "#bookish")), ["remove_tag", "a", { value: "#book" }])[0]), "#bookish");
});

/* ---------- Blocks ---------- */

test("block kinds, looks and lists keep the block's id", () => {
  const d = () => doc(p("a", "text"));
  assert.equal(edit(d(), ["heading", "a", { value: "subtitle" }])[0].attrs.level, 2);
  assert.equal(edit(d(), ["heading", "a", { value: "caption" }])[0].attrs.variant, "caption");
  assert.equal(edit(d(), ["block_kind", "a", { value: "code" }])[0].type, "codeBlock");
  const [quote] = edit(d(), ["block_kind", "a", { value: "quote" }]);
  assert.deepEqual([quote.type, quote.content[0].attrs.id], ["blockquote", "a"]);
  const [look] = edit(d(), ["decoration", "a", { value: "glow" }], ["block_color", "a", { value: "#112233" }], ["align", "a", { value: "center" }], ["font", "a", { value: "mono" }]);
  assert.deepEqual([look.attrs.decoration, look.attrs.blockColor, look.attrs.textAlign, look.attrs.font], ["glow", "#112233", "center", "mono"]);
  const tasks = edit(d(), ["list", "a", { value: "task" }], ["task_checked", "a", { value: "true" }]);
  assert.deepEqual([tasks[0].type, tasks[0].content[0].attrs.checked], ["taskList", true]);
  const plain = edit(doc(list("l", item("i", "x"))), ["list", "i", { value: "none" }]);
  assert.deepEqual([plain[0].type, plain[0].attrs.id], ["paragraph", "i"]);
});
test("due dates only go on tasks", () => {
  const tasks = doc({ type: "taskList", attrs: { id: "l" }, content: [task("k", "Pay")] });
  assert.equal(edit(tasks, ["task_due", "k", { value: "2026-04-01" }])[0].content[0].content[0].content.at(-1).marks[0].attrs.date, "2026-04-01");
  refused(() => edit(doc(p("a", "x")), ["task_due", "a", { value: "2026-04-01" }]), /not a task/);
});
test("appends above the empty last line", () => {
  assert.deepEqual(texts(edit(doc(p("a", "x"), p("z", "")), ["append", "d_one", { text: "one\n\ntwo" }])), ["x", "one", "two", ""]);
});
test("inserts next to a block, and splits a list for other kinds", () => {
  const d = doc(list("l", item("i", "1"), item("j", "2")));
  assert.deepEqual(kinds(edit(d, ["insert_blocks", "i", { text: "between", position: "after" }])), ["bulletList", "paragraph", "bulletList"]);
  assert.deepEqual(kinds(edit(d, ["insert_blocks", "i", { text: "first", position: "before" }])), ["paragraph", "bulletList"]);
  assert.deepEqual(texts(edit(d, ["insert_blocks", "i", { text: "- new", position: "after" }])[0].content), ["1", "new", "2"]);
});
test("moves blocks and list items", () => {
  const d = doc(p("a", "a"), p("b", "b"), list("l", item("i", "1"), item("j", "2")));
  assert.deepEqual(texts(edit(d, ["move_block", "a", { target: "b", position: "after" }])).slice(0, 2), ["b", "a"]);
  const out = edit(d, ["move_block", "i", { target: "a", position: "before" }]);
  assert.deepEqual([kinds(out), out[0].content[0].attrs.id], [["bulletList", "paragraph", "paragraph", "bulletList"], "i"]);
  assert.deepEqual(texts(edit(d, ["move_block", "i", { target: "j", position: "after" }])[2].content), ["2", "1"]);
  const nested = doc(list("l", item("i", "1", list("m", item("j", "2")))));
  refused(() => edit(nested, ["move_block", "i", { target: "j" }]), /into itself/);
});
test("deletes text, never attachments or blocks with something under them", () => {
  assert.deepEqual(texts(edit(doc(p("a", "a"), p("b", "b")), ["delete_block", "a"])), ["b"]);
  assert.equal(edit(doc(p("a", "a")), ["delete_block", "a"]).length, 1);
  assert.deepEqual(kinds(edit(doc(list("l", item("i", "1")), p("b", "b")), ["delete_block", "i"])), ["paragraph"]);
  refused(() => edit(doc({ type: "image", attrs: { id: "m", assetId: "x.png" } }), ["delete_block", "m"]), /won't delete/);
  refused(() => edit(doc(list("l", item("i", "1", list("m", item("j", "2"))))), ["delete_block", "i"]), /nested/);
});
test("separators, images, files and new collections", () => {
  const out = edit(doc(p("a", "a")), ["insert_separator", "a", { value: "wave" }]);
  assert.deepEqual([out[1].type, out[1].attrs.variant], ["horizontalRule", "wave"]);
  assert.equal(edit(doc(...out), ["separator_style", out[1].attrs.id, { value: "page_break" }])[1].type, "pageBreak");
  const asset = `${"0".repeat(16)}.png`;
  assert.equal(edit(doc(p("a", "a")), ["insert_image", "a", { value: asset, text: "Alt" }])[1].attrs.alt, "Alt");
  assert.equal(edit(doc(p("a", "a")), ["insert_file", "a", { value: asset, text: "x.png", expectedText: "12" }])[1].attrs.size, 12);
  refused(() => edit(doc(p("a", "a")), ["insert_image", "a", { value: "/etc/x.png" }]), /copied by Draft/);
  assert.equal(edit(doc({ type: "image", attrs: { id: "m", assetId: asset } }), ["image_caption", "m", { text: "Hi" }])[0].attrs.caption, "Hi");
  assert.equal(edit(doc(p("a", "a")), ["collection_create", "a", { text: "Books" }])[1].attrs.data.name, "Books");
});
test("a failing edit fails them all", () => {
  const d = doc(p("a", "one")), before = JSON.stringify(d);
  refused(() => edit(d, ["heading", "a", { value: "title" }], ["bold", "a", { text: "zzz" }]), /exactly once/);
  assert.equal(JSON.stringify(d), before);
});
test("replacing a note keeps the ids and formatting of what stays", () => {
  const d = doc(p("a", "keep", [{ type: "bold" }]), p("b", "old"));
  const out = edit(d, ["replace_document", "d_one", { text: "# New\n\nkeep\n\nmore" }]);
  const kept = out.find((n) => nodeText(n) === "keep");
  assert.deepEqual([kept.attrs.id, kept.content[0].marks[0].type], ["a", "bold"]);
  const ids = []; walk({ content: out }, (n) => { if (n.attrs?.id) ids.push(n.attrs.id); });
  assert.equal(new Set(ids).size, ids.length);
  refused(() => edit(doc(table), ["replace_document", "d_one", { text: "x" }]), /tables/);
});

/* ---------- Tables and collections ---------- */

test("table edits name rows and cells by id", () => {
  const rows = (...e) => edit(doc(table), ...e)[0].content.map((r) => r.content.map(nodeText).join(""));
  const at = (action, target, more) => [action, "t", { target, ...more }];
  assert.deepEqual(rows(at("table_set_cell", "ca", { text: "**A**", expectedText: "a" })), ["Ab", "cd"]);
  assert.deepEqual(rows(at("table_insert_row", "r0", { text: "x | y" })), ["ab", "xy", "cd"]);
  assert.deepEqual(rows(at("table_move_row", "r0", { value: "r1" })), ["cd", "ab"]);
  assert.deepEqual(rows(at("table_delete_row", "r0")), ["cd"]);
  assert.deepEqual(rows(at("table_insert_column", "ca", { text: "x | y", position: "before" })), ["xab", "ycd"]);
  assert.deepEqual(rows(at("table_move_column", "ca", { value: "cb" })), ["ba", "dc"]);
  assert.deepEqual(rows(at("table_delete_column", "ca")), ["b", "d"]);
  refused(() => rows(at("table_set_cell", "ca", { text: "x", expectedText: "z" })), /changed/);
  refused(() => rows(at("table_delete_row", "r0"), at("table_delete_row", "r1")), /at least one row/);
});
test("collection edits check values and report their pages", () => {
  const data = starterCollection("Books"), status = data.fields.find((f) => f.type === "select"), d = doc({ type: "collection", attrs: { id: "c", data } });
  const run = (from, ...e) => changeNote(from, e.map(([action, more]) => ({ action, blockId: "c", ...more })), OPTIONS);
  const one = run(d, ["collection_add_item", { text: "Emma", value: JSON.stringify({ [status.name]: status.options[0] }) }]), made = one.content.content[0].attrs.data.items[0];
  assert.deepEqual([one.pages, made.values[status.id]], [[{ id: made.docId, title: "Emma" }], status.options[0]]);
  const next = { ...d, content: one.content };
  assert.deepEqual(run(next, ["collection_update_item", { target: made.id, value: "{}", text: "Persuasion" }]).titles, [{ id: made.docId, title: "Persuasion" }]);
  assert.deepEqual(run(next, ["collection_delete_item", { target: made.id }]).trashed, [made.docId]);
  refused(() => run(d, ["collection_add_item", { value: JSON.stringify({ [status.name]: "Nope" }) }]), /isn't an option/);
  refused(() => run(d, ["collection_add_item", { value: "{\"Missing\":1}" }]), /no field/);
  refused(() => run(d, ["collection_rename_field", { target: status.id, text: "Title" }]), /already has/);
  const views = run(d, ["collection_add_field", { text: "Pages", value: "number" }], ["collection_set_view", { target: data.views[0].id, value: '{"name":"Long","filters":[{"field":"pages","op":"gt","value":"300"}],"sort":[{"field":"title"}]}' }]).content.content[0].attrs.data.views;
  assert.deepEqual([views[0].name, views[0].filters[0].op, views[0].sort[0].field], ["Long", "gt", "title"]);
  refused(() => run(d, ["collection_set_view", { target: data.views[0].id, value: '{"filters":[{"field":"title","op":"drop"}]}' }]), /Filter op/);
});
test("styles must exist", () => {
  assert.equal(changeNote(doc(p("a")), [{ action: "document_style", blockId: "d_one", value: "ember" }], OPTIONS).appearance.styleId, "ember");
  refused(() => changeNote(doc(p("a")), [{ action: "document_style", blockId: "d_one", value: "nope" }], OPTIONS), /no style/);
});

/* ---------- Search and files ---------- */

test("search ranks rare and title words first", () => {
  assert.deepEqual(terms("The Boxes, fixes and Žlutý glass"), ["box", "fix", "zluty", "glass"]);
  const block = (id, text) => ({ id, text });
  const hits = rank("winter garden", { a: { blocks: [block("1", "garden tools"), block("2", "winter garden plan")] }, b: { blocks: [block("3", "garden"), block("4", "other")] } }, { a: "", b: "" });
  assert.equal(hits[0].blockId, "2");
  assert.deepEqual(rank("the of", { a: { blocks: [block("1", "the of")] } }, {}), []);
});
test("only plain, allowed files are taken", async () => {
  const dir = temp(), file = (n, data = "x") => { writeFileSync(path.join(dir, n), data); return path.join(dir, n); };
  const ok = await checkFile(file("a.png"), "insert_image");
  assert.deepEqual([ok.name, ok.size, ok.sha256.length], ["a.png", 1, 64]);
  symlinkSync(path.join(dir, "a.png"), path.join(dir, "link.png"));
  for (const [name, action] of [[file("a.sh"), "insert_file"], [file("a.pdf"), "insert_image"], [file("empty.png", ""), "insert_image"], [path.join(dir, "link.png"), "insert_image"], [path.join(dir, "none.png"), "insert_image"], ["a.png", "insert_image"]]) await assert.rejects(checkFile(name, action), AgentError, name);
});
test("the activity list survives a half written line and stays short", async () => {
  const store = new AgentStore(temp());
  assert.deepEqual(await store.activity(), []);
  await store.record({ time: 1, client: "x", tool: "t" });
  const file = path.join(store.dir, "activity.jsonl");
  writeFileSync(file, `${`${JSON.stringify({ time: 2, client: "y".repeat(400), tool: "t" })}\n`.repeat(1_200)}{"half`);
  await store.record({ time: 3, client: "x", tool: "t" });
  assert.ok((await store.activity()).length <= 1_000);
  await store.clearActivity();
  assert.deepEqual(await store.activity(), []);
});

/* ---------- The server ---------- */

async function vaultWith(settings = {}) {
  const dir = temp(), vault = new Vault(dir), one = doc(p("a", "winter garden"), list("l", item("i", "1", list("m", item("j", "2")))), table, p("z", "")), two = { ...emptyDoc({ id: "d_two", title: "Two" }) }, gone = emptyDoc({ id: "d_gone", title: "Gone" });
  const base = emptyLibrary(), meta = (d, more) => ({ id: d.id, title: d.title, createdAt: 1, updatedAt: 1, viewedAt: 1, starred: false, spaceId: base.space.id, ...more });
  await vault.prepare();
  for (const d of [one, two, gone]) await vault.saveDoc(d);
  await vault.saveLibrary({ ...base, settings: { ...base.settings, ...settings }, docs: { d_one: meta(one), d_two: meta(two), d_gone: meta(gone, { deletedAt: 5 }) } });
  return dir;
}
async function connect(dir, name = "Tester") {
  const child = spawn(process.execPath, ["tools/draft-mcp.mjs", "--vault", dir], { stdio: ["pipe", "pipe", "inherit"] }), waiting = new Map();
  let n = 0;
  createInterface({ input: child.stdout }).on("line", (l) => { const m = JSON.parse(l); waiting.get(m.id)(m); });
  const ask = (method, params) => new Promise((ok) => { const id = ++n; waiting.set(id, ok); child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); });
  const hello = await ask("initialize", { clientInfo: { name }, protocolVersion: "2025-06-18" });
  const call = async (tool, args = {}) => { const { result: { content: [{ text }], isError } } = await ask("tools/call", { name: tool, arguments: args }); return isError ? { error: text } : /^[[{]/.test(text) ? JSON.parse(text) : text; };
  return { child, ask, hello, call, close: () => { child.stdin.end(); return new Promise((ok) => child.once("exit", ok)); } };
}
const snapshot = (dir) => Object.fromEntries(["library.json", ...readdirSync(path.join(dir, "docs")).map((f) => `docs/${f}`)].map((f) => [f, readFileSync(path.join(dir, f), "utf8") + statSync(path.join(dir, f)).mtimeMs]));

test("the server reads notes, queues proposals and never touches a note", async () => {
  const dir = await vaultWith(), before = snapshot(dir), s = await connect(dir);
  assert.equal(s.hello.result.protocolVersion, "2025-06-18");
  assert.equal((await s.ask("nope")).error.code, -32601);
  s.child.stdin.write("not json\n{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n");
  const { tools } = (await s.ask("tools/list")).result;
  assert.equal(tools.length, 21);
  assert.deepEqual((await s.call("draft_list_documents")).map((d) => d.id).sort(), ["d_one", "d_two"]);
  assert.equal((await s.call("draft_search", { query: "gardens" }))[0].block_id, "a");
  assert.match(await s.call("draft_read_document", { document_id: "d_one" }), /winter garden/);
  const read = await s.call("draft_read_structure", { document_id: "d_one" });
  assert.deepEqual(read.blocks.map((b) => [b.id, b.text]), [["a", "winter garden"], ["i", "1"], ["j", "2"], ["t", "abcd"], ["z", ""]]);
  assert.equal(read.blocks[3].rows[1].cells[0].id, "cc");
  assert.match((await s.call("draft_read_document", { document_id: "d_gone" })).error, /deleted/);
  assert.match((await s.call("draft_read_document", { document_id: "../library" })).error, /invalid/);
  assert.match((await s.call("draft_read_document", { document_id: "constructor" })).error, /invalid/);
  assert.match((await s.call("draft_read_document")).error, /required/);
  assert.match((await s.call("draft_search", { query: "x", limit: "3" })).error, /integer/);
  assert.match((await s.call("draft_none")).error, /Unknown/);

  const good = { document_id: "d_one", expected_revision: read.revision, instruction: "Make it bold", edits: [{ action: "bold", block_id: "a", text: "winter" }] };
  const queued = await s.call("draft_propose_note_edits", good);
  assert.equal(queued.status, "pending");
  assert.equal((await s.call("draft_request_status", { request_id: queued.request_id })).status, "pending");
  assert.match((await s.call("draft_propose_note_edits", { ...good, expected_revision: REV })).error, /Read it again/);
  assert.match((await s.call("draft_propose_note_edits", { ...good, edits: [{ action: "bold", block_id: "a", text: "summer" }] })).error, /exactly once/);
  assert.match((await s.call("draft_propose_note_edits", { ...good, edits: [{ action: "link_note", block_id: "a", text: "winter", value: "d_gone" }] })).error, /deleted/);
  assert.match((await s.call("draft_propose_note_edits", { ...good, edits: [{ action: "delete_block", block_id: "a" }] })).error, /doesn't allow Tester/);
  assert.match((await s.call("draft_propose_delete_document", { document_id: "d_one", expected_revision: read.revision, instruction: "x" })).error, /Destructive|destructive/);
  assert.match((await s.call("draft_propose_daily_append", { markdown: "x", instruction: "x" })).error, /doesn't exist yet/);
  assert.equal((await s.call("draft_propose_create_folder", { name: "Trips", instruction: "x" })).status, "pending");
  assert.match((await s.call("draft_propose_create_folder", { name: "a/b", instruction: "x" })).error, /can't contain/);
  assert.equal((await s.call("draft_propose_create_document", { title: "New", markdown: "# Hi", instruction: "x" })).status, "pending");
  await s.close();
  const store = new AgentStore(dir), pending = await store.pending();
  assert.equal(pending.length, 3);
  assert.ok(pending.every((x) => x.client === "Tester"));
  assert.deepEqual(snapshot(dir), before);
  assert.ok((await store.activity()).every((a) => !("text" in a) && a.client === "Tester"));
});
test("the server obeys the user's permissions", async () => {
  const dir = await vaultWith({ agentPermissions: { Quiet: { read: false, propose: true, destructive: false }, Strong: { read: true, propose: true, destructive: true } } });
  const [quiet, strong] = await Promise.all([connect(dir, "Quiet"), connect(dir, "Strong")]);
  assert.match((await quiet.call("draft_list_spaces")).error, /Settings › Agents/);
  const revision = await strong.call("draft_document_revision", { document_id: "d_one" });
  assert.equal(revision, revisionOf(await new AgentStore(dir).doc("d_one")));
  assert.equal((await strong.call("draft_propose_delete_document", { document_id: "d_one", expected_revision: revision, instruction: "x" })).status, "pending");
  await Promise.all([quiet.close(), strong.close()]);
});
test("a vault from another version is not read", async () => {
  const dir = await vaultWith(), file = path.join(dir, "library.json"), s = await connect(dir);
  writeFileSync(file, readFileSync(file, "utf8").replace(/"schemaVersion":\s*2/, '"schemaVersion":3'));
  assert.match((await s.call("draft_list_spaces")).error, /not supported/);
  await s.close();
});
test("folder changes change the library's revision, documents do not", () => {
  const lib = emptyLibrary();
  assert.equal(libraryRevision({ ...lib, docs: { x: { id: "x" } } }), libraryRevision(lib));
  assert.notEqual(libraryRevision({ ...lib, folders: [{ id: "f", name: "F", spaceId: lib.space.id }] }), libraryRevision(lib));
});
