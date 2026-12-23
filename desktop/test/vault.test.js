import { test } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Vault, SNAPSHOT_INTERVAL, SNAPSHOTS_KEPT } from "../src/core/vault.js";
import { emptyDoc } from "../src/core/model.js";
import { firstRun } from "../src/core/seed.js";
import { plainText } from "../src/core/blocks.js";
import { encodeJSON } from "../src/core/json.js";

const fixtures = fileURLToPath(new URL("./fixtures/vaults/", import.meta.url));
async function copyOf(name) {
  const dir = path.join(await mkdtemp(path.join(tmpdir(), "draft-test-")), "Vault");
  if (name) await cp(path.join(fixtures, name), dir, { recursive: true });
  const vault = new Vault(dir);
  await vault.prepare();
  return vault;
}
const list = (vault, sub) => readdir(path.join(vault.dir, sub)).catch(() => []);
const read = async (vault, p) => JSON.parse(await readFile(path.join(vault.dir, p), "utf8"));

test("first run: no library, then a seeded one round-trips", async () => {
  const vault = await copyOf(null);
  assert.equal(await vault.loadLibrary(), null);
  const { library, docs } = firstRun();
  for (const d of docs) await vault.saveDoc(d);
  await vault.saveLibrary(library);
  const again = new Vault(vault.dir);
  assert.deepEqual(await again.loadLibrary(), library);
  assert.deepEqual(await again.loadDoc(docs[0].id), docs[0]);
});

for (const name of ["v0", "v1", "v2"]) {
  test(`opens the Mac app's ${name} fixture vault without losing text, ids or unknown fields`, async () => {
    const vault = await copyOf(name);
    const before = await read(vault, "library.json");
    const lib = await vault.loadLibrary();
    assert.equal(lib.schemaVersion, 2);
    const oldDocs = Array.isArray(before.docs) ? before.docs : Object.values(before.docs);
    assert.deepEqual(Object.keys(lib.docs).sort(), oldDocs.map((d) => d.id).sort());
    for (const file of await list(vault, "docs")) {
      const raw = await read(vault, `docs/${file}`);
      const doc = await vault.loadDoc(raw.id);
      assert.equal(plainText(doc.content), plainText(raw.content));
      for (const k of Object.keys(raw)) assert.ok(k in doc, `${file}: ${k} kept`);
      await vault.saveDoc(doc);
      assert.equal((await new Vault(vault.dir).loadDoc(raw.id)).title, raw.title ?? "");
    }
    const migrated = (before.schemaVersion ?? 0) < 2;
    assert.equal((await list(vault, "backups")).some((f) => f.endsWith(`library.v${before.schemaVersion ?? 0}.json`)), migrated);
  });
}

test("a newer schema opens read-only and is never written", async () => {
  const vault = await copyOf("v2");
  const file = path.join(vault.dir, "library.json");
  const newer = encodeJSON({ ...(await read(vault, "library.json")), schemaVersion: 99 });
  await writeFile(file, newer);
  await assert.rejects(vault.loadLibrary(), /newer Draft/);
  await assert.rejects(vault.saveLibrary({}), /newer Draft/);
  assert.equal(await readFile(file, "utf8"), newer);
});

test("an unreadable library is copied to backups and never overwritten", async () => {
  const vault = await copyOf("v2");
  await writeFile(path.join(vault.dir, "library.json"), "{ broken");
  await assert.rejects(vault.loadLibrary());
  await assert.rejects(vault.saveLibrary({}), /could not be read/);
  assert.ok((await list(vault, "backups")).some((f) => f.endsWith("library.unreadable.json")));
  assert.equal(await readFile(path.join(vault.dir, "library.json"), "utf8"), "{ broken");
});

test("a document changed on disk by something else is kept before it is replaced", async () => {
  const vault = await copyOf(null);
  const doc = emptyDoc({ id: "d_a", title: "Mine" });
  assert.equal(await vault.saveDoc(doc), null);
  const theirs = encodeJSON({ ...doc, title: "Theirs" });
  await writeFile(vault.docPath("d_a"), theirs);
  const copy = await vault.saveDoc({ ...doc, title: "Mine 2" });
  assert.equal(await readFile(copy, "utf8"), theirs);
  assert.equal((await vault.loadDoc("d_a")).title, "Mine 2");
  assert.equal(await vault.saveDoc({ ...doc, title: "Mine 3" }), null);
});

test("versions: one per interval, manual ones always, thirty kept per source", async () => {
  const vault = await copyOf(null);
  const doc = emptyDoc({ id: "d_a" });
  await vault.saveDoc(doc);
  await vault.saveDoc({ ...doc, title: "Soon after" });
  assert.equal((await vault.snapshots("d_a")).length, 1);
  for (let i = 0; i < SNAPSHOTS_KEPT + 3; i++) await vault.snapshotNow({ ...doc, title: `v${i}` }, "manual", Date.now() + i * SNAPSHOT_INTERVAL);
  const snaps = await vault.snapshots("d_a");
  assert.equal(snaps.filter((s) => s.source === "manual").length, SNAPSHOTS_KEPT);
  assert.equal((await vault.loadSnapshot("d_a", snaps[0].name)).title, `v${SNAPSHOTS_KEPT + 2}`);
  await assert.rejects(vault.loadSnapshot("d_a", "../../library.json"), /Invalid version/);
});

test("writes keep their order and leave no temporary files", async () => {
  const vault = await copyOf(null);
  const doc = emptyDoc({ id: "d_a" });
  await Promise.all(Array.from({ length: 20 }, (_, i) => vault.saveDoc({ ...doc, title: String(i) })));
  assert.equal((await vault.loadDoc("d_a")).title, "19");
  assert.deepEqual(await list(vault, "docs"), ["d_a.json"]);
});

test("unsafe names are refused", async () => {
  const vault = await copyOf(null);
  for (const id of ["../x", "", "a/b", "a.b"]) assert.throws(() => vault.docPath(id));
  assert.throws(() => vault.assetPath("../../etc/passwd"));
  await assert.rejects(vault.writeExport(vault.dir, "out", { files: [{ path: "../../escape.md", content: "" }], assets: [] }), /escapes/);
});

test("assets are stored once by content and exported; missing ones are reported", async () => {
  const vault = await copyOf(null);
  const a = await vault.putAsset(Buffer.from("same"), "PNG");
  assert.equal(await vault.putAsset(Buffer.from("same"), ".png"), a);
  assert.match(a, /^[a-f0-9]{32}\.png$/);
  const gone = `${"0".repeat(32)}.png`;
  const out = await vault.writeExport(vault.dir, "out", { files: [{ path: "a.md", content: "hi" }], assets: [a, gone] });
  assert.deepEqual(out.missing, [gone]);
  assert.match((await vault.writeExport(vault.dir, "out", { files: [], assets: [a] })).target, /out 2$/);
});

test("purging removes the file and its versions", async () => {
  const vault = await copyOf(null);
  await vault.saveDoc(emptyDoc({ id: "d_a" }));
  await vault.purgeDoc("d_a");
  assert.equal(await vault.loadDoc("d_a"), null);
  assert.deepEqual(await vault.snapshots("d_a"), []);
});
