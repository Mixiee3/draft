import { test } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Vault } from "../src/core/vault.js";
import { emptyDoc } from "../src/core/model.js";
import { firstRun } from "../src/core/seed.js";
import { applyDerived } from "../src/core/blocks.js";
import { checkVault, journals } from "../src/core/vaultcheck.js";
import { applyRepair, planRepair, undoRepair } from "../src/core/vaultrepair.js";
import { createArchive, restoreArchive } from "../src/core/archive.js";
import { openZip, writeZip } from "../src/core/zip.js";

const temp = () => mkdtemp(path.join(tmpdir(), "draft-test-"));
const para = (id, text, marks) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text, ...(marks ? { marks } : {}) }] });
async function vaultWith(...docs) {
  const vault = new Vault(path.join(await temp(), "Vault")), { library } = firstRun();
  await vault.prepare();
  for (const d of docs) await vault.saveDoc(d);
  await vault.saveLibrary({ ...library, docs: Object.fromEntries(docs.map((d) => [d.id, applyDerived({ id: d.id, createdAt: 1, updatedAt: 1, viewedAt: 1, starred: false, spaceId: library.space.id }, d)])) });
  return vault;
}
const file = (v, ...p) => path.join(v.dir, ...p);
const json = async (v, ...p) => JSON.parse(await readFile(file(v, ...p), "utf8"));
const kinds = async (v) => (await checkVault(v.dir)).issues.map((i) => i.kind).sort();
const repairAll = async (v) => { const { issues } = await checkVault(v.dir); return applyRepair(v.dir, await planRepair(v.dir, issues), { summary: "test" }); };
async function snapshot(dir) {
  const out = {};
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) if (e.isFile() && !e.parentPath.includes("backups")) out[path.relative(dir, path.join(e.parentPath, e.name))] = await readFile(path.join(e.parentPath, e.name), "utf8");
  return out;
}
const note = (id, title, ...content) => emptyDoc({ id, title, content });

test("a healthy vault has no problems and checking changes nothing", async () => {
  const v = await vaultWith(note("d_a", "A", para("b_1", "one"))), before = await snapshot(v.dir);
  const report = await checkVault(v.dir);
  assert.deepEqual([report.issues, report.notes], [[], 1]);
  assert.deepEqual(await snapshot(v.dir), before);
});

test("every kind of damage is found, repaired in one step and can be undone", async () => {
  const link = [{ type: "docLink", attrs: { docId: "d_nowhere" } }];
  const v = await vaultWith(note("d_a", "A", para("b_1", "one"), para("b_1", "two")), note("d_b", "B", para("b_2", "keep me")), note("d_c", "C", para("b_3", "gone", link)), note("d_e", "E", para("b_5", "x")));
  const asset = await v.putAsset(Buffer.from("picture"), "png");
  await writeFile(file(v, "docs/d_b.json"), "{ damaged"); // its version from the first save is intact
  await rm(file(v, "docs/d_e.json")); await rm(file(v, "history/d_e"), { recursive: true });
  await writeFile(file(v, "docs/d_new.json"), JSON.stringify(note("d_other", "Unlisted", para("b_4", "hello"))));
  await writeFile(file(v, "docs/d_a.json.1.tmp"), "left");
  await mkdir(file(v, "index")); await writeFile(file(v, "index/index.json"), "nope");
  const lib = await json(v, "library.json");
  await writeFile(file(v, "library.json"), JSON.stringify({ ...lib, docs: { ...lib.docs, d_a: { ...lib.docs.d_a, folderId: "f_x", parentDocId: "d_x" } } }));

  assert.deepEqual(await kinds(v), ["blockIdDuplicate", "docIdMismatch", "docMalformed", "docMissing", "docUnlisted", "folderMissing", "indexInvalid", "linkBroken", "parentMissing", "tempFile"]);
  const before = await snapshot(v.dir), folder = await repairAll(v);
  assert.deepEqual(await kinds(v), ["assetUnused", "linkBroken"], "links are kept; attachments count as unused only once every note can be read");
  assert.match(JSON.stringify(await json(v, "docs/d_b.json")), /keep me/);
  const after = await json(v, "library.json");
  assert.equal(after.docs.d_new.title, "Unlisted");
  assert.ok(!after.docs.d_e && !after.docs.d_a.folderId && !after.docs.d_a.parentDocId);
  assert.equal((await json(v, "docs/d_a.json")).content.content[0].attrs.id, "b_1");

  const second = await repairAll(v);
  await assert.rejects(stat(file(v, "assets", asset)));
  await undoRepair(v.dir, second);
  assert.equal((await stat(file(v, "assets", asset))).size, 7);
  await undoRepair(v.dir, folder);
  assert.deepEqual(await snapshot(v.dir), before);
  assert.deepEqual((await journals(v.dir)).map((j) => j.journal.state), ["undone", "undone"]);
});

test("an attachment moved to a backup comes back when a note needs it", async () => {
  const v = await vaultWith(note("d_a", "A", para("b_1", "one"))), asset = await v.putAsset(Buffer.from("picture"), "png");
  await repairAll(v);
  await v.saveDoc({ ...note("d_a", "A", { type: "image", attrs: { id: "b_i", assetId: asset } }) });
  assert.deepEqual(await kinds(v), ["assetMissing"]);
  await repairAll(v);
  assert.equal(await readFile(file(v, "assets", asset), "utf8"), "picture");
});

test("a damaged library is rebuilt from the notes with what the newest backup knew", async () => {
  const v = await vaultWith(note("d_a", "A", para("b_1", "one")), note("d_b", "B", { type: "pageCard", attrs: { id: "b_c", docId: "d_c" } }));
  const lib = await json(v, "library.json");
  await mkdir(file(v, "backups"));
  await writeFile(file(v, "backups/2026-01-01T00-00-00Z-library.v1.json"), JSON.stringify({ ...lib, docs: { d_a: { ...lib.docs.d_a, starred: true } } }));
  await writeFile(file(v, "docs/d_c.json"), JSON.stringify(note("d_c", "C", para("b_2", "child"))));
  await writeFile(file(v, "library.json"), "[");
  assert.deepEqual(await kinds(v), ["libraryUnreadable"]);
  await repairAll(v);
  const { docs, space } = await json(v, "library.json");
  assert.deepEqual([docs.d_a.starred, docs.d_b.title, docs.d_c.parentDocId, space.id], [true, "B", "d_b", lib.space.id]);
});

test("a vault from a newer Draft is never changed", async () => {
  const v = await vaultWith(note("d_a", "A", para("b_1", "one")));
  await writeFile(file(v, "library.json"), JSON.stringify({ ...(await json(v, "library.json")), schemaVersion: 99 }));
  await writeFile(file(v, "docs/x.tmp"), "left");
  const before = await snapshot(v.dir);
  assert.equal(await repairAll(v), null);
  assert.deepEqual(await snapshot(v.dir), before);
});

test("a repair that does not hold is rolled back; an interrupted one is offered for rollback", async () => {
  const v = await vaultWith(note("d_a", "A", para("b_1", "one"))), before = await snapshot(v.dir);
  await assert.rejects(applyRepair(v.dir, { files: { "docs/d_a.json": "broken", "docs/d_z.json": "x" }, rollbacks: [], fixes: [] }, { summary: "bad" }), /Every file was put back/);
  assert.deepEqual(await snapshot(v.dir), before);
  const [{ folder, journal }] = await journals(v.dir);
  assert.equal(journal.state, "rolledBack");
  await writeFile(file(v, "backups", folder, "journal.json"), JSON.stringify({ ...journal, state: "writing" }));
  await writeFile(file(v, "docs/d_a.json"), "half");
  assert.ok((await kinds(v)).includes("journalOpen"));
  await undoRepair(v.dir, folder);
  assert.deepEqual(await snapshot(v.dir), before);
  await assert.rejects(undoRepair(v.dir, "../x"), /Invalid/);
  await writeFile(file(v, "backups", folder, "journal.json"), JSON.stringify({ ...journal, state: "writing", touched: [], created: ["../../outside"] }));
  await assert.rejects(undoRepair(v.dir, folder), /outside the vault/);
});

test("a backup archive restores to the same files and passes the check", async () => {
  const v = await vaultWith(note("d_a", "Příliš žluťoučký", para("b_1", "one")));
  await v.putAsset(Buffer.alloc(100_000, 7), "png");
  await mkdir(file(v, "index")); await writeFile(file(v, "index/index.json"), "{}");
  const out = await temp(), { file: zip, count } = await createArchive(v.dir, out, { appVersion: "0.0.0" });
  assert.equal(count, 4); // the library, the note, its version and the picture
  const { dir, check } = await restoreArchive(zip, out);
  const { [path.join("index", "index.json")]: _index, ...expected } = await snapshot(v.dir);
  assert.deepEqual(await snapshot(dir), expected);
  assert.deepEqual(check.issues.map((i) => i.kind), ["assetUnused"]);
  await assert.rejects(restoreArchive(zip, out), /already there/);
});

test("damaged and foreign archives restore nothing", async () => {
  const out = await temp(), make = async (name, files) => { const f = path.join(out, `${name}.zip`); await writeZip(f, files.map(([n, d]) => ({ name: n, data: Buffer.from(d) }))); return f; };
  const manifest = (p, sha256 = "00") => JSON.stringify({ format: 1, files: [{ path: p, size: 1, sha256 }] });
  await assert.rejects(restoreArchive(await make("other", [["a.txt", "x"]]), out), /isn't a Draft backup/);
  await assert.rejects(restoreArchive(await make("evil", [["r/manifest.json", manifest("../../evil")], ["r/vault/../../evil", "x"]]), out), /isn't a Draft backup/);
  await assert.rejects(restoreArchive(await make("changed", [["r/manifest.json", manifest("library.json")], ["r/vault/library.json", "x"]]), out), /is missing or changed/);
  await writeFile(path.join(out, "text.zip"), "not a zip at all, only text");
  await assert.rejects(restoreArchive(path.join(out, "text.zip"), out), /not a \.zip|cut short/);
  assert.deepEqual((await readdir(out)).filter((n) => !n.endsWith(".zip")), []);
});

test("a changed byte in a zip is noticed", async () => {
  const f = path.join(await temp(), "a.zip");
  await writeZip(f, [{ name: "a", data: Buffer.from("hello") }]);
  const bytes = await readFile(f); bytes[LOCAL_NAME_END] ^= 1; await writeFile(f, bytes);
  const zip = await openZip(f);
  await assert.rejects(zip.read("a", 100), /damaged/);
  await assert.rejects(zip.read("a", 2), /can't be read/);
  await zip.close();
});
const LOCAL_NAME_END = 31;

test("a repair says beforehand what it does and what it leaves", async () => {
  const v = await vaultWith(note("d_a", "A", para("b_1", "one")));
  await writeFile(file(v, "docs/d_a.json"), "{ damaged");
  await rm(path.join(v.dir, "history"), { recursive: true });
  await writeFile(file(v, "docs/x.json.tmp"), "x");
  const plan = await planRepair(v.dir, (await checkVault(v.dir)).issues);
  assert.equal(plan.steps.length, 1);
  assert.match(plan.steps[0], /x\.json\.tmp/);
  assert.equal(plan.skipped.length, 1);
});
