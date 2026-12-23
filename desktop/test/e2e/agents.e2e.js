// Agents for real: the MCP server beside the running app; proposals are reviewed, applied and undone in the window.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { after, test } from "node:test";
import { app, docNamed, library, newDoc, onDisk, saved, text, useApp } from "./helpers.mjs";

useApp();
let server, n = 0;
const waiting = new Map();
const ask = (method, params) => new Promise((ok) => { const id = ++n; waiting.set(id, ok); server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); });
const call = async (name, args = {}) => { const { result } = await ask("tools/call", { name, arguments: args }); if (result.isError) throw new Error(result.content[0].text); return JSON.parse(result.content[0].text); };
const status = async (id, want) => { for (let i = 0; i < 80; i++) { const s = await call("draft_request_status", { request_id: id }); if (s.status === want) return s; await new Promise((r) => setTimeout(r, 60)); } throw new Error(`${id} is not ${want}`); };
const structure = (title) => call("draft_read_structure", { document_id: Object.values(library().docs).find((m) => m.title === title).id });
const review = (what) => app.waitFor(`the review of ${what}`, `document.querySelector('.agent')?.textContent.includes(${JSON.stringify(what)}) && !document.querySelector('.agent .primary').disabled`);
const button = (label) => app.click(".agent .buttons button", label);
const propose = async (title, instruction, make) => { const s = await structure(title); return (await call("draft_propose_note_edits", { document_id: s.documentId, expected_revision: s.revision, instruction, edits: make(s) })).request_id; };

test("an agent starts the server as Settings › Agents says", async () => {
  const run = await app.run("window.draft.agentServer()");
  assert.equal(run.args.at(-1), app.vault);
  server = spawn(run.command, run.args, { env: { ...process.env, ...run.env }, stdio: ["pipe", "pipe", "inherit"] });
  createInterface({ input: server.stdout }).on("line", (l) => { const m = JSON.parse(l); waiting.get(m.id)(m); });
  await ask("initialize", { clientInfo: { name: "Robot" } });
  await newDoc("Trip");
  await app.type("Pack the bags\nBook a train");
  await saved();
});
after(() => server?.kill());

test("a proposal is shown, applied to the open note and taken back with one Undo", async () => {
  const id = await propose("Trip", "Tidy the trip", (s) => [{ action: "heading", block_id: s.blocks[0].id, value: "subtitle" }, { action: "insert_blocks", block_id: s.blocks[1].id, text: "- Tickets\n- Snacks" }]);
  await review("Tidy the trip");
  assert.match(await app.run("document.querySelector('.agent').textContent"), /Robot proposes.*Tickets/s);
  if (process.env.SHOTS) await app.screenshot(path.join(process.env.SHOTS, "review.png"));
  assert.equal(docNamed("Trip").content.content[0].type, "paragraph");
  await button("Apply");
  await status(id, "accepted");
  assert.deepEqual(docNamed("Trip").content.content.map((b) => b.type).slice(0, 3), ["heading", "paragraph", "bulletList"]);
  await app.click(".toast button", "Undo");
  await onDisk("the undo", () => docNamed("Trip").content.content[0].type === "paragraph" && docNamed("Trip").content.content.length === 2);
});

test("Ctrl+Z in the note undoes the whole proposal too", async () => {
  const id = await propose("Trip", "Two edits", (s) => [{ action: "bold", block_id: s.blocks[0].id, text: "bags" }, { action: "append", block_id: s.documentId, text: "Added by a robot" }]);
  await review("Two edits");
  await button("Apply");
  await status(id, "accepted");
  await app.waitFor("the new line", "document.querySelector('.ProseMirror').textContent.includes('Added by a robot')");
  await app.click(".ProseMirror p", "Pack");
  await app.press("ctrl+z");
  await onDisk("both edits gone", () => { const d = docNamed("Trip"); return !text(d.content).includes("robot") && !JSON.stringify(d.content).includes("bold"); });
});

test("rejecting changes nothing, and Later keeps the proposal", async () => {
  const id = await propose("Trip", "Unwanted", (s) => [{ action: "append", block_id: s.documentId, text: "No" }]);
  await review("Unwanted");
  await button("Later");
  assert.equal((await call("draft_request_status", { request_id: id })).status, "pending");
  await app.press("ctrl+,");
  await app.click(".settings-tabs button, .row", "Agents");
  await app.waitFor("activity", "document.querySelector('.settings').textContent.includes('Robot: propose note edits')");
  if (process.env.SHOTS) await app.screenshot(path.join(process.env.SHOTS, "agents.png"));
  await app.click(".option button", "Review");
  await review("Unwanted");
  await button("Reject");
  await status(id, "rejected");
  assert.ok(!text(docNamed("Trip").content).includes("No"));
});

test("a note changed after it was read is left alone", async () => {
  await app.press("ctrl+o"); await app.type("Trip\n");
  await app.waitFor("Trip", "document.querySelector('.doc-title')?.value === 'Trip'");
  const id = await propose("Trip", "Too late", (s) => [{ action: "append", block_id: s.documentId, text: "Late" }]);
  await review("Too late");
  await button("Later");
  await app.click(".ProseMirror p", "Pack");
  await app.type("X");
  await saved();
  await app.press("ctrl+,");
  await app.click(".settings-tabs button, .row", "Agents");
  await app.click(".option button", "Review");
  await review("Too late");
  await button("Apply");
  assert.match((await status(id, "stale")).result, /changed after/);
  assert.ok(!text(docNamed("Trip").content).includes("Late"));
});

test("new notes and folders, several notes at once, and a file", async () => {
  const made = await call("draft_propose_create_document", { title: "From robot", markdown: "# Plan\n\n- [ ] One", instruction: "New note" });
  await review("New note");
  await button("Apply");
  await status(made.request_id, "accepted");
  assert.deepEqual(docNamed("From robot").content.content.map((b) => b.type), ["heading", "taskList"]);
  const folder = await call("draft_propose_create_folder", { name: "Robots", instruction: "New folder" });
  await review("New folder");
  await button("Apply");
  await status(folder.request_id, "accepted");
  assert.equal(library().folders.at(-1).name, "Robots");

  const [a, b] = [await structure("Trip"), await structure("From robot")];
  const both = await call("draft_propose_multi_note_edits", { instruction: "Both notes", notes: [a, b].map((s) => ({ document_id: s.documentId, expected_revision: s.revision, edits: [{ action: "append", block_id: s.documentId, text: "In both" }] })) });
  await review("Both notes");
  await button("Apply");
  await status(both.request_id, "accepted");
  assert.ok(["Trip", "From robot"].every((t) => text(docNamed(t).content).includes("In both")));
  await app.click(".toast button", "Undo");
  await onDisk("both undone", () => ["Trip", "From robot"].every((t) => !text(docNamed(t).content).includes("In both")));

  const picture = path.join(app.dir, "picture.png");
  writeFileSync(picture, readFileSync(new URL("../../assets/icon.png", import.meta.url)));
  const image = await propose("From robot", "A picture", (s) => [{ action: "insert_image", block_id: s.blocks[0].id, value: picture, text: "Icon" }]);
  await review("A picture");
  await button("Apply");
  await status(image, "accepted");
  const { assetId } = docNamed("From robot").content.content.find((x) => x.type === "image").attrs;
  assert.deepEqual(readFileSync(path.join(app.vault, "assets", assetId)), readFileSync(picture));
  const swapped = await propose("From robot", "Swapped", (s) => [{ action: "insert_image", block_id: s.blocks[0].id, value: picture }]);
  await review("Swapped");
  writeFileSync(picture, "something else");
  await button("Apply");
  assert.match((await status(swapped, "failed")).result, /changed after/);
});

test("a collection and its pages follow a proposal and its Undo; styles too", async () => {
  await newDoc("Shelf");
  await app.type("Books I like");
  await saved();
  const made = await propose("Shelf", "Make a list", (s) => [{ action: "collection_create", block_id: s.blocks[0].id, text: "Books" }]);
  await review("Make a list");
  await button("Apply");
  await status(made, "accepted");
  const block = () => docNamed("Shelf").content.content.find((b) => b.type === "collection"), pages = () => Object.values(library().docs).filter((m) => ["Emma", "Persuasion"].includes(m.title));
  const add = await propose("Shelf", "Add books", () => ["Emma", "Persuasion"].map((text) => ({ action: "collection_add_item", block_id: block().attrs.id, text })));
  await review("Add books");
  await button("Apply");
  await status(add, "accepted");
  assert.equal(block().attrs.data.items.length, 2);
  assert.deepEqual(pages().map((m) => m.id).sort(), block().attrs.data.items.map((i) => i.docId).sort());
  assert.ok(pages().every((m) => m.parentDocId === docNamed("Shelf").id && docNamed(m.title)));
  await app.click(".toast button", "Undo");
  await onDisk("no items, pages in the trash", () => block().attrs.data.items.length === 0 && pages().every((m) => m.deletedAt != null));

  const look = await propose("Shelf", "Warmer look", (s) => [{ action: "document_style", block_id: s.documentId, value: "ember" }]);
  await review("Warmer look");
  await app.waitFor("both looks", "document.querySelectorAll('.agent .looks > div').length === 2");
  await button("Apply");
  await status(look, "accepted");
  assert.equal(docNamed("Shelf").appearance.styleId, "ember");
  await app.click(".toast button", "Undo");
  await onDisk("the old look", () => docNamed("Shelf").appearance.styleId === "paper");
});

test("deleting needs the permission, which the user gives in Settings", async () => {
  const s = await structure("From robot"), remove = () => call("draft_propose_delete_document", { document_id: s.documentId, expected_revision: s.revision, instruction: "Remove it" });
  const fresh = await structure("From robot");
  Object.assign(s, fresh);
  await assert.rejects(remove, /Settings › Agents/);
  await app.press("ctrl+,");
  await app.click(".settings-tabs button, .row", "Agents");
  await app.click("[aria-label='Destructive changes for Robot']");
  await onDisk("the permission", () => library().settings.agentPermissions.Robot.destructive === true);
  const { request_id } = await remove();
  await review("Remove it");
  await button("Apply");
  await status(request_id, "accepted");
  await onDisk("the note in the trash", () => library().docs[s.documentId].deletedAt != null);
  await app.click(".toast button", "Undo");
  await onDisk("the note back", () => library().docs[s.documentId].deletedAt == null);
  assert.deepEqual(app.problems, []);
});
