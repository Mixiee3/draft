import { test } from "node:test";
import assert from "node:assert/strict";
import { slidesOf } from "../src/core/slides.js";
import { dueReminders, reminderTime } from "../src/core/reminders.js";
import { newerRelease } from "../src/core/updates.js";
import { assetNames, readDraftExport } from "../src/core/importing.js";

const t = (type, text, attrs) => ({ type, attrs, content: [{ type: "text", text }] });
const li = (type, text, attrs, ...more) => ({ type, attrs, content: [t("paragraph", text), ...more] });

test("headings become slides; deeper headings, lists and quotes become lines", () => {
  const slides = slidesOf({ content: [t("paragraph", "intro"), t("heading", "One", { level: 1 }), t("heading", "small", { level: 3 }),
    { type: "taskList", content: [li("taskItem", "done", { checked: true }), li("taskItem", "open", {}, { type: "bulletList", content: [li("listItem", "deep")] })] },
    { type: "image" }, t("paragraph", ""), t("heading", "Two", { level: 2 }), { type: "callout", content: [t("paragraph", "tip")] }] }, "Talk");
  assert.deepEqual(slides.map((s) => [s.title, s.lines.map((l) => `${l.kind}${l.depth} ${l.text}`)]), [
    ["Talk", ["text0 intro"]], ["One", ["subheading0 small", "done0 done", "task0 open", "bullet1 deep"]], ["Two", ["quote0 tip"]]]);
});

test("reminders come at the task's time, or at the chosen hour, once", () => {
  const now = new Date(2026, 4, 2, 9, 0).getTime(), task = (block, due, checked = false) => ({ doc: "d", task: { block, due, checked } });
  const tasks = [task("a", "2026-05-02"), task("b", "2026-05-02T08:30"), task("c", "2026-05-02T09:30"), task("d", "2026-05-02", true), task("e"), task("f", "2026-04-20")];
  const ids = (since) => dueReminders(tasks, { since, now, hour: 9 }).map((x) => x.task.block);
  assert.deepEqual(ids(0), ["b", "a"]);
  assert.deepEqual(ids(now - 60_000), ["a"]);
  assert.deepEqual(ids(now), []);
  assert.equal(reminderTime("soon", 9), null);
});

test("only a newer release for this system counts", () => {
  const page = "https://github.com/Mixiee3/draft/releases/tag/", r = (tag_name, extra) => ({ tag_name, html_url: page + tag_name, ...extra });
  const list = [r("v9.0.0"), r("windows-v0.3.0"), r("linux-v0.2.0"), r("linux-v0.10.0"), r("linux-v0.9.0"), r("linux-v2.0.0", { draft: true }), { ...r("linux-v3.0.0"), html_url: "https://evil.example/" }, r("linux-vnext"), null];
  const found = newerRelease(list, "linux", "0.1.0");
  assert.deepEqual([found.version, found.url], ["0.10.0", `${page}linux-v0.10.0`]);
  assert.equal(newerRelease(list, "win32", "0.1.0").version, "0.3.0");
  assert.equal(newerRelease(list, "linux", "0.10.0"), null);
  assert.equal(newerRelease({ message: "rate limited" }, "linux", "0.1.0"), null);
  assert.equal(newerRelease(list, "darwin", "0.1.0"), null);
});

test("beta versions count on the beta channel alone, and a skipped version stays quiet", () => {
  const page = "https://github.com/Mixiee3/draft/releases/tag/", r = (tag_name) => ({ tag_name, html_url: page + tag_name });
  const list = [r("linux-v0.3.0"), r("linux-v0.4.0-beta.2"), r("linux-v0.4.0-beta.10")];
  assert.equal(newerRelease(list, "linux", "0.2.0").version, "0.3.0");
  assert.equal(newerRelease(list, "linux", "0.2.0", { channel: "beta" }).version, "0.4.0-beta.10");
  assert.equal(newerRelease([...list, r("linux-v0.4.0")], "linux", "0.4.0-beta.10").version, "0.4.0");
  assert.equal(newerRelease(list, "linux", "0.2.0", { skipped: "0.3.0" }), null);
});

test("an update is only installable with a file from this repository and its checksum", () => {
  const files = "https://github.com/Mixiee3/draft/releases/download/linux-v0.3.0/", digest = `sha256:${"a".repeat(64)}`;
  const asset = { name: "Draft-Installer-0.3.0.AppImage", size: 5, digest, browser_download_url: `${files}Draft-Installer-0.3.0.AppImage` };
  const find = (assets) => newerRelease([{ tag_name: "linux-v0.3.0", html_url: "https://github.com/Mixiee3/draft/releases/tag/linux-v0.3.0", published_at: "2026-12-01T10:00:00Z", body: "## New\n- One\n* Two **bold**\n\nText", assets }], "linux", "0.1.0");
  assert.deepEqual(find([{ name: "SHA256SUMS" }, asset]).file, { name: asset.name, size: 5, sha256: "a".repeat(64), url: asset.browser_download_url });
  assert.deepEqual([find([asset]).notes, find([asset]).date], [["One", "Two bold"], "2026-12-01"]);
  for (const bad of [{ digest: null }, { browser_download_url: "https://evil.example/x.AppImage" }, { name: "../x.AppImage" }, { name: "Draft-Setup-0.3.0.exe" }]) assert.equal(find([{ ...asset, ...bad }]).file, null);
});

const DOC = { schemaVersion: 1, createdAt: 1, updatedAt: 1, appearance: {} };
const exported = (extra) => JSON.stringify({ format: "draft-export", formatVersion: 1, docs: [], ...extra });

test("ids already used get new ones and every reference follows", () => {
  const library = { docs: { d_a: {} }, folders: [{ id: "f_a" }], userStyles: [{ id: "s_have" }] };
  const doc = (id, ...content) => ({ ...DOC, id, title: id, content: { type: "doc", content } });
  const items = { type: "collection", attrs: { id: "b_1", data: { items: [{ docId: "d_a" }, { docId: "d_b" }] } } };
  const link = { type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "docLink", attrs: { docId: "d_a" } }, { type: "bold" }] }] };
  const { notes, folders, styles, unreadable } = readDraftExport(exported({ docs: [doc("d_a", items), doc("d_b", link, { type: "pageCard", attrs: { docId: "d_a" } }), { id: "d_c", schemaVersion: 99 }], metas: [{ id: "d_b", folderId: "f_a", parentDocId: "d_a", deletedAt: 5 }, { id: "d_a", folderId: "f_gone" }],
    folders: [{ id: "f_a", name: "A" }, { id: "f_b", name: "B", parentId: "f_a" }, { id: "f_c", name: "C", parentId: "f_gone" }], styles: [{ id: "s_have", tokens: {} }, { id: "s_new", tokens: {} }] }), library);
  const [a, b] = notes;
  assert.equal(unreadable, 1);
  assert.notEqual(a.doc.id, "d_a");
  assert.deepEqual(a.doc.content.content[0].attrs.data.items.map((i) => i.docId), [a.doc.id, "d_b"]);
  assert.deepEqual([b.doc.content.content[0].content[0].marks[0].attrs.docId, b.doc.content.content[1].attrs.docId, b.meta.parentDocId], [a.doc.id, a.doc.id, a.doc.id]);
  assert.deepEqual([b.meta.folderId, folders[1].parentId, folders[2].parentId, a.meta.folderId], [folders[0].id, folders[0].id, undefined, undefined]);
  assert.notEqual(folders[0].id, "f_a");
  assert.deepEqual(styles.map((s) => s.id), ["s_new"]);
  assert.ok(!("deletedAt" in b.meta));
});

test("an id that could leave the vault folder is replaced; foreign files are refused", () => {
  const library = { docs: {}, folders: [], userStyles: [] };
  const { notes } = readDraftExport(exported({ docs: [{ ...DOC, id: "../../evil", title: "x", content: { type: "doc", content: [] } }] }), library);
  assert.match(notes[0]?.doc.id ?? "d_none", /^d_\w+$/);
  assert.throws(() => readDraftExport("{", library), /not valid JSON/);
  assert.throws(() => readDraftExport("null", library), /not a Draft export/);
});

test("attachments are collected from pictures, covers and backgrounds", () => {
  const doc = (content, appearance) => ({ content: { type: "doc", content }, appearance });
  assert.deepEqual(assetNames([doc([{ type: "image", attrs: { assetId: "a.png" } }], { cover: { assetId: "b.png" }, overrides: { backdrop: { image: "asset:c.png" } } }), doc([{ type: "image", attrs: { assetId: "a.png" } }], {})]), ["a.png", "b.png", "c.png"]);
});
