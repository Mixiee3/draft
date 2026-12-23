import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, utimes, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { assetList, backupHealth, cleanupCandidates, listBackups, planRestore, previewBackup, trashPaths } from "../src/core/backups.js";
import { rollbackPlan, validateMigration } from "../src/core/migrationcheck.js";
import { applyDerived } from "../src/core/blocks.js";
import { emptyDoc } from "../src/core/model.js";
import { firstRun } from "../src/core/seed.js";
import { Vault } from "../src/core/vault.js";
import { checkVault } from "../src/core/vaultcheck.js";
import { applyRepair, planLibraryRebuild, planRepair, undoRepair } from "../src/core/vaultrepair.js";

const DAY = 86_400_000;
const para = (id, text) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
const note = (id, title, ...content) => emptyDoc({ id, title, content });
const read = async (v, ...p) => JSON.parse(await readFile(path.join(v.dir, ...p), "utf8"));
const put = async (v, name, data) => { const f = path.join(v.dir, name); await mkdir(path.dirname(f), { recursive: true }); await writeFile(f, typeof data === "string" ? data : JSON.stringify(data)); return f; };
async function vaultWith(...docs) {
  const v = new Vault(path.join(await mkdtemp(path.join(tmpdir(), "draft-test-")), "Vault")), { library } = firstRun();
  await v.prepare();
  for (const d of docs) await v.saveDoc(d);
  await v.saveLibrary({ ...library, docs: Object.fromEntries(docs.map((d) => [d.id, applyDerived({ id: d.id, createdAt: 1, updatedAt: 1, viewedAt: 1, starred: false, spaceId: library.space.id }, d)])) });
  return v;
}
const OLD_NOTE = { id: "d_a", title: "Old", content: { type: "doc", content: [para("b_1", "before")] } };

test("the catalog names every kind of backup, newest first", async () => {
  const v = await vaultWith(note("d_a", "A", para("b_1", "one")));
  await v.snapshotNow(note("d_a", "A", para("b_1", "two")), "manual");
  await put(v, "backups/2026-01-01T00-00-00Z-doc-d_a.v0.json", OLD_NOTE);
  await put(v, "backups/2026-01-02T00-00-00Z-library.unreadable.json", "[");
  await put(v, "backups/unused-2026-01-03T00-00-00Z/a.png", "picture");
  await put(v, "backups/notes.txt", "mine");
  await put(v, "docs/d_a.json.tmp", "x");
  const folder = await applyRepair(v.dir, await planRepair(v.dir, (await checkVault(v.dir)).issues), { summary: "Repair of 1 problem" });
  const items = await listBackups(v.dir), kind = (p) => items.find((i) => i.path.startsWith(p));
  assert.equal(items.filter((i) => i.kind === "version").length, 2);
  assert.deepEqual([...new Set(items.map((i) => i.kind))].sort(), ["change", "migration", "other", "unreadableCopy", "unusedFiles", "version"]);
  assert.deepEqual([kind("backups/2026-01-01").docId, kind("backups/2026-01-01").source], ["d_a", "Before updating docs/d_a.json from schema 0"]);
  assert.deepEqual([kind(`backups/${folder}`).state, kind(`backups/${folder}`).source], ["done", "Repair of 1 problem"]);
  assert.ok(items.every((x, i) => !i || items[i - 1].at >= x.at));
  assert.ok(kind("backups/unused-").bytes === 7 && kind("backups/unused-").isFolder);

  const health = await backupHealth(v.dir, items);
  assert.deepEqual([health.items, health.notesWithVersions, health.unreadable], [items.length, 1, []]);
  assert.match((await previewBackup(v.dir, kind("history/d_a")))[0], /“A” · 1 words · 1 blocks/);
  assert.match((await previewBackup(v.dir, kind(`backups/${folder}`)))[0], /Applied · 1 files saved, 0 created/);
  assert.deepEqual(await previewBackup(v.dir, kind("backups/unused-")), ["1 files", "• a.png"]);
  assert.match((await previewBackup(v.dir, kind("backups/2026-01-02")))[0], /not readable as a library/);
});

test("a version that can't be read is reported", async () => {
  const v = await vaultWith(note("d_a", "A", para("b_1", "one")));
  await put(v, "history/d_a/1000.json", "{ damaged");
  const items = await listBackups(v.dir);
  assert.deepEqual((await backupHealth(v.dir, items)).unreadable, ["history/d_a/1000.json"]);
  assert.deepEqual(await previewBackup(v.dir, items.at(-1)), ["This copy can't be read."]);
});

test("cleaning up keeps the newest version of a note and an interrupted change", () => {
  const now = 100 * DAY, item = (kind, days, more) => ({ kind, at: now - days * DAY, path: `${kind}${days}`, ...more });
  const items = [item("version", 40, { docId: "a" }), item("version", 50, { docId: "a" }), item("version", 5, { docId: "b" }), item("version", 60, { docId: "b" }), item("change", 40, { state: "writing" }), item("change", 45, { state: "done" }), item("migration", 10)];
  assert.deepEqual(cleanupCandidates(items, { now }).map((i) => i.path), ["version50", "version60", "change45"]);
});

test("only backups can go to the trash, never an interrupted change", async () => {
  const v = await vaultWith(note("d_a", "A")), items = await listBackups(v.dir);
  assert.deepEqual(trashPaths(v.dir, items, [items[0].path]), [path.join(v.dir, items[0].path)]);
  for (const bad of ["docs/d_a.json", "backups/../docs/d_a.json", "library.json", "backups"]) assert.throws(() => trashPaths(v.dir, items, [bad]), /not a backup/);
  assert.throws(() => trashPaths(v.dir, [{ path: "backups/x", state: "writing" }], ["backups/x"]), /interrupted/);
});

test("a copy from before an update and moved files can be restored, and that can be undone", async () => {
  const v = await vaultWith(note("d_a", "New", para("b_1", "after")));
  await put(v, "backups/2026-01-01T00-00-00Z-doc-d_a.v0.json", OLD_NOTE);
  await put(v, "backups/unused-2026/0123456789abcdef.png", "picture");
  const items = await listBackups(v.dir);
  const folder = await applyRepair(v.dir, await planRestore(v.dir, items.find((i) => i.kind === "migration")), { summary: "Restore docs/d_a.json", kind: "restore" });
  assert.equal((await read(v, "docs/d_a.json")).title, "Old");
  assert.equal((await read(v, "backups", folder, "journal.json")).kind, "restore");
  await undoRepair(v.dir, folder);
  assert.equal((await read(v, "docs/d_a.json")).title, "New");
  await applyRepair(v.dir, await planRestore(v.dir, items.find((i) => i.kind === "unusedFiles")), { summary: "Put back", kind: "restore" });
  assert.equal(await readFile(path.join(v.dir, "assets/0123456789abcdef.png"), "utf8"), "picture");
});

test("attachments are listed as used, unused or missing with the notes that use them", async () => {
  const v = await vaultWith(), used = await v.putAsset(Buffer.from("used"), "png"), unused = await v.putAsset(Buffer.from("nobody"), "pdf"), gone = "0123456789abcdef.zip";
  const lib = await read(v, "library.json"), doc = note("d_a", "A", { type: "image", attrs: { id: "b_1", assetId: used } }, { type: "file", attrs: { id: "b_2", assetId: gone } });
  await v.saveDoc(doc);
  await v.saveLibrary({ ...lib, docs: { d_a: { ...applyDerived({ id: "d_a", createdAt: 1, viewedAt: 1, spaceId: lib.space.id }, doc), updatedAt: 77 } } });
  assert.deepEqual((await assetList(v.dir)).map((a) => [a.name, a.status, a.kind, a.bytes, a.users, a.lastUsed]), [
    [gone, "missing", "Archive", 0, ["d_a"], 77], [unused, "unused", "PDF", 6, [], null], [used, "used", "Image (PNG)", 4, ["d_a"], 77]]);
});

test("rebuilding the library keeps its settings and finds unlisted notes", async () => {
  const v = await vaultWith(note("d_a", "A", para("b_1", "one"))), lib = await read(v, "library.json");
  await v.saveLibrary({ ...lib, docs: { ...lib.docs, d_gone: { ...lib.docs.d_a, id: "d_gone" }, d_a: { ...lib.docs.d_a, starred: true, title: "stale" } } });
  await put(v, "docs/d_b.json", note("d_b", "B"));
  await applyRepair(v.dir, await planLibraryRebuild(v.dir), { summary: "Rebuild" });
  const { docs, space } = await read(v, "library.json");
  assert.deepEqual([Object.keys(docs).sort(), docs.d_a.starred, docs.d_a.title, space.id], [["d_a", "d_b"], true, "A", lib.space.id]);
});

test("a migration is tried on the vault's contents without writing anything", async () => {
  const v = await vaultWith(note("d_a", "A", para("b_1", "one")));
  const current = await validateMigration(v.dir);
  assert.deepEqual([current.ok, current.needsMigration, current.librarySchema, current.docSchemas, current.documents], [true, false, 2, { 1: 1 }, 1]);
  const lib = await read(v, "library.json");
  await put(v, "library.json", { schemaVersion: 1, space: lib.space, docs: lib.docs, folders: [], mystery: 1 });
  await put(v, "docs/d_a.json", { ...OLD_NOTE, title: "A", odd: true });
  const before = await readFile(path.join(v.dir, "library.json"), "utf8"), report = await validateMigration(v.dir);
  assert.deepEqual([report.ok, report.needsMigration, report.docSchemas], [true, true, { 0: 1 }]);
  assert.equal(report.expectedChanges.length, 2);
  assert.ok(report.unknownFields.includes("library.json: mystery") && report.unknownFields.includes("docs/d_a.json: odd"));
  assert.equal(await readFile(path.join(v.dir, "library.json"), "utf8"), before);
  await put(v, "docs/d_a.json", { ...OLD_NOTE, schemaVersion: 99 });
  assert.match((await validateMigration(v.dir)).problems[0], /schema 99/);
  await put(v, "library.json", "[");
  assert.match((await validateMigration(v.dir)).problems[0], /not a JSON object/);
});

test("rolling back puts the newest copy of each file back", async () => {
  const v = await vaultWith(note("d_a", "New", para("b_1", "after")));
  await put(v, "backups/2026-01-01T00-00-00Z-doc-d_a.v0.json", { ...OLD_NOTE, title: "Older" });
  await put(v, "backups/2026-02-01T00-00-00Z-doc-d_a.v0.json", OLD_NOTE);
  const plan = await rollbackPlan(v.dir);
  assert.deepEqual([Object.keys(plan.files), plan.steps.length], [["docs/d_a.json"], 1]);
  await applyRepair(v.dir, plan, { summary: "Roll back", kind: "rollback" });
  assert.equal((await read(v, "docs/d_a.json")).title, "Old");
});
