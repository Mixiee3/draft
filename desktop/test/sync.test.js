// Sync between computers: merging, encryption, joining, deletion, interrupted transfers and random edits.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { emptyDoc, emptyLibrary, normalizeMeta } from "../src/core/model.js";
import { SyncEngine } from "../src/core/sync/engine.js";
import { libraryEntities } from "../src/core/sync/entities.js";
import { merge3, mergeDocs } from "../src/core/sync/merge.js";
import { syncVault } from "../src/core/sync/run.js";
import { keyFromText, keyToText, newKey, SyncStore } from "../src/core/sync/store.js";
import { encodeJSON } from "../src/core/json.js";
import { Vault } from "../src/core/vault.js";

const root = mkdtempSync(path.join(os.tmpdir(), "draft-sync-test-"));
after(() => rmSync(root, { recursive: true, force: true }));
let made = 0;
const folder = (name) => path.join(root, `${++made}-${name}`);
const p = (id, text, more) => ({ type: "paragraph", attrs: { id, ...more }, content: [{ type: "text", text }] });
const li = (id, text) => ({ type: "listItem", attrs: { id }, content: [p(`${id}p`, text)] });
const docOf = (...blocks) => ({ type: "doc", content: blocks });
const texts = (n) => (n.type === "text" ? [n.text] : (n.content ?? []).flatMap(texts));

/** A computer with its own vault; `shared` is the folder both see. */
async function computer(name, shared, key, { space = "My Space" } = {}) {
  const dir = folder(name), vault = new Vault(path.join(dir, "vault")), store = new SyncStore(shared, key);
  await vault.prepare();
  const lib = emptyLibrary();
  await vault.saveLibrary({ ...lib, space: { ...lib.space, name: space }, spaces: [{ ...lib.space, name: space }] });
  await store.open();
  const engine = () => new SyncEngine({ vault, store, stateFile: path.join(dir, "state.json"), device: `dev_${name}`, name });
  let current = engine();
  const self = {
    vault, store, name, dir,
    sync: (options = {}) => syncVault({ vault, engine: current, ...options }),
    restart: () => { current = engine(); },
    lib: () => vault.loadLibrary(), doc: (id) => vault.loadDoc(id),
    edit: async (id, change, at = Date.now()) => { const doc = await vault.loadDoc(id); await vault.saveDoc({ ...doc, ...change(doc), updatedAt: at }); },
    meta: async (change) => vault.saveLibrary(change(await vault.loadLibrary())),
    add: async (id, title, blocks, more = {}) => {
      const l = await vault.loadLibrary(), doc = { ...emptyDoc({ id, title }), content: docOf(...blocks) };
      await vault.saveDoc(doc);
      await vault.saveLibrary({ ...l, docs: { ...l.docs, [id]: normalizeMeta({ title, spaceId: l.space.id, ...more }, id) } });
    },
  };
  return self;
}
async function pair(options) { const shared = folder("shared"), key = newKey(); return { shared, key, mac: await computer("mac", shared, key, options), pc: await computer("pc", shared, key) }; }
const rounds = async (n, ...all) => { for (let i = 0; i < n; i++) for (const c of all) await c.sync(); };

/* ---------- Merging ---------- */

const merged = (b, w, l) => { const r = mergeDocs(b && { doc: { content: docOf(...b) }, meta: {} }, { doc: { content: docOf(...w) }, meta: {} }, { doc: { content: docOf(...l) }, meta: {} }, (id) => `${id}_2`); return { text: texts(r.value.doc.content), ids: r.value.doc.content.content.map((x) => x.attrs.id), conflicts: r.conflicts, content: r.value.doc.content.content }; };
const A = p("a", "A"), B = p("b", "B"), D = p("d", "D");

test("edits to different blocks both survive, in either order", () => {
  for (const [w, l] of [[[p("a", "A1"), B], [A, p("b", "B1"), D]], [[A, p("b", "B1"), D], [p("a", "A1"), B]]]) assert.deepEqual(merged([A, B], w, l).text, ["A1", "B1", "D"]);
});
test("the same block changed twice keeps the newer one and says so", () => {
  const r = merged([A], [p("a", "new")], [p("a", "old")]);
  assert.deepEqual([r.text, r.conflicts.length], [["new"], 1]);
});
test("a deletion holds unless the other side edited the block", () => {
  assert.deepEqual(merged([A, B], [A], [A, B]).text, ["A"]);
  assert.deepEqual(merged([A, B], [A], [A, p("b", "B1")]).text, ["A", "B1"]);
  assert.deepEqual(merged([A, B], [A, p("b", "B1")], [A]).text, ["A", "B1"]);
});
test("moving a block and editing another are combined", () => {
  assert.deepEqual(merged([A, B, D], [p("a", "A1"), B, D], [D, A, B]).text, ["D", "A1", "B"]);
});
test("list items merge one by one; a list emptied by both sides goes away", () => {
  const list = (...items) => ({ type: "bulletList", attrs: { id: "l" }, content: items });
  assert.deepEqual(merged([list(li("x", "1"), li("y", "2"))], [list(li("x", "1a"), li("y", "2"))], [list(li("x", "1"), li("y", "2b"), li("z", "3"))]).text, ["1a", "2b", "3"]);
  assert.deepEqual(merged([list(li("x", "1"), li("y", "2")), A], [list(li("x", "1")), A], [list(li("y", "2")), A]).text, ["A"]);
});
test("a block moved into a toggle and edited in place is never lost", () => {
  const box = (...inner) => ({ type: "toggleList", attrs: { id: "t" }, content: [{ type: "toggleItem", attrs: { id: "ti" }, content: [p("h", "head"), ...inner] }] });
  const r = merged([A, box()], [box(A)], [p("a", "edited"), box()]);
  assert.ok(r.text.includes("A") && r.text.includes("edited"));
  assert.equal(new Set(r.ids).size, r.ids.length);
});
test("without a common version both sides' blocks are kept", () => assert.deepEqual(merged(null, [A], [B]).text.sort(), ["A", "B"]));
test("collection items merge field by field", () => {
  const data = (values, extra = []) => ({ items: [{ id: "i1", docId: "d", values }, ...extra], name: "C" });
  const r = merge3(data({ s: "To do" }), data({ s: "Done" }), data({ s: "To do", n: 4 }, [{ id: "i2", docId: "e", values: {} }]));
  assert.deepEqual(r.value, data({ s: "Done", n: 4 }, [{ id: "i2", docId: "e", values: {} }]));
  assert.deepEqual(r.conflicts, []);
});

/* ---------- Key and folder ---------- */

test("the key survives copying by hand and catches mistakes", () => {
  const key = newKey(), text = keyToText(key);
  assert.deepEqual(keyFromText(` ${text.toLowerCase().replaceAll("-", " ")} `), key);
  const wrong = text.slice(0, 7) + (text[7] === "A" ? "B" : "A") + text.slice(8);
  assert.throws(() => keyFromText(wrong), /complete sync key/);
  assert.throws(() => keyFromText("hello"), /complete sync key/);
});
test("nothing readable is stored, and a wrong key or a swapped file is refused", async () => {
  const { shared, mac } = await pair();
  await mac.add("d_1", "Secret title", [p("s", "very private words")]);
  await mac.sync();
  const files = readdirSync(shared, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
  assert.ok(files.length > 3);
  for (const f of files) assert.ok(!/private|Secret|d_1/.test(f + readFileSync(f, "latin1")), f);
  await assert.rejects(new SyncStore(shared, newKey()).open(), /does not belong/);
  const [one, two] = files.filter((f) => f.includes("objects"));
  cpSync(one, two);
  assert.equal(await mac.store.read(path.basename(two)), null);
});

/* ---------- Two computers ---------- */

test("notes, folders and attachments travel both ways", async () => {
  const { mac, pc } = await pair();
  const asset = await mac.vault.putAsset(Buffer.from("picture"), "png");
  await mac.add("d_mac", "From Mac", [p("m", "hello"), { type: "image", attrs: { id: "img", assetId: asset, alt: "" } }], { folderId: "f_1", starred: true });
  await mac.meta((l) => ({ ...l, folders: [{ id: "f_1", spaceId: l.space.id, name: "Work", order: 0, createdAt: 1 }], settings: { ...l.settings, tagColors: { work: "#112233" }, theme: "dark" } }));
  await pc.add("d_pc", "From PC", [p("q", "hi")]);
  await rounds(2, mac, pc);
  const [a, b] = [await mac.lib(), await pc.lib()];
  assert.deepEqual(Object.keys(b.docs).sort(), ["d_mac", "d_pc"]);
  assert.deepEqual(Object.keys(a.docs).sort(), ["d_mac", "d_pc"]);
  assert.equal(b.spaces.length, 1, "the two “My Space” became one");
  assert.equal(b.docs.d_mac.spaceId, b.space.id);
  assert.deepEqual([b.docs.d_mac.starred, b.docs.d_mac.excerpt, b.folders[0].name], [true, "hello", "Work"]);
  assert.deepEqual([b.settings.tagColors.work, b.settings.theme], ["#112233", "system"], "the theme stays on its computer");
  assert.equal(readFileSync(pc.vault.assetPath(asset), "utf8"), "picture");
});

test("Spaces with other names stay apart", async () => {
  const { mac, pc } = await pair({ space: "Studio" });
  await mac.add("d_1", "Mine", [A]);
  await rounds(2, mac, pc);
  const lib = await pc.lib();
  assert.deepEqual(lib.spaces.map((s) => s.name).sort(), ["My Space", "Studio"]);
  assert.notEqual(lib.docs.d_1.spaceId, lib.space.id);
});

test("offline edits of one note merge; a clash keeps the other version in history", async () => {
  const { mac, pc } = await pair();
  await mac.add("d_1", "Plan", [A, B]);
  await rounds(2, mac, pc);
  await mac.edit("d_1", () => ({ content: docOf(p("a", "mac a"), p("b", "mac b")) }), Date.now() + 1000);
  await pc.edit("d_1", () => ({ content: docOf(A, p("b", "pc b"), D) }), Date.now() + 5000);
  await mac.sync();
  const result = await pc.sync();
  assert.deepEqual(result.merged.map((m) => [m.title, m.conflict]), [["Plan", true]]);
  await rounds(2, mac, pc);
  for (const c of [mac, pc]) assert.deepEqual(texts((await c.doc("d_1")).content), ["mac a", "pc b", "D"], c.name);
  const versions = await Promise.all((await pc.vault.snapshots("d_1")).map((s) => pc.vault.loadSnapshot("d_1", s.name)));
  assert.ok(versions.some((v) => texts(v.content).includes("mac b")));
});

test("starring on one side and renaming on the other both hold; deleting forever travels; an edit undoes it", async () => {
  const { mac, pc } = await pair();
  for (const id of ["d_1", "d_2", "d_3"]) await mac.add(id, id, [A]);
  await rounds(2, mac, pc);
  await mac.meta((l) => ({ ...l, docs: { ...l.docs, d_1: { ...l.docs.d_1, starred: true } } }));
  await pc.edit("d_1", () => ({ title: "Renamed" }));
  const drop = (id) => (l) => ({ ...l, docs: Object.fromEntries(Object.entries(l.docs).filter(([k]) => k !== id)) });
  await mac.meta(drop("d_2")); await mac.vault.purgeDoc("d_2");
  await mac.meta(drop("d_3")); await mac.vault.purgeDoc("d_3");
  await pc.edit("d_3", () => ({ content: docOf(p("a", "still needed")) }));
  await rounds(3, mac, pc);
  for (const c of [mac, pc]) {
    const l = await c.lib();
    assert.deepEqual([l.docs.d_1.starred, l.docs.d_1.title, "d_2" in l.docs, "d_3" in l.docs], [true, "Renamed", false, true], c.name);
  }
  assert.equal(await pc.doc("d_2"), null);
});

test("a vault that suddenly lost most notes stops the sync instead of deleting them everywhere", async () => {
  const { mac, pc } = await pair();
  for (let i = 0; i < 12; i++) await mac.add(`d_${i}`, `N${i}`, [A]);
  await rounds(2, mac, pc);
  await mac.meta((l) => ({ ...l, docs: {} }));
  await assert.rejects(mac.sync(), /12 of 12 notes would be deleted/);
  await pc.sync();
  assert.equal(Object.keys((await pc.lib()).docs).length, 12);
});

test("a missing or half-copied file delays the sync and deletes nothing", async () => {
  const { shared, mac, pc } = await pair();
  await mac.add("d_1", "One", [A]);
  await rounds(2, mac, pc);
  const before = new Set(readdirSync(path.join(shared, "Draft Sync/objects"), { recursive: true }));
  await mac.edit("d_1", () => ({ content: docOf(p("a", "changed")) }));
  await mac.sync();
  const fresh = readdirSync(path.join(shared, "Draft Sync/objects"), { recursive: true }).filter((f) => !before.has(f) && f.length > 10).map((f) => path.join(shared, "Draft Sync/objects", f));
  assert.equal(fresh.length, 1);
  const whole = readFileSync(fresh[0]);
  writeFileSync(fresh[0], whole.subarray(0, 60));
  assert.deepEqual((await pc.sync()).waiting, ["mac"]);
  assert.deepEqual(texts((await pc.doc("d_1")).content), ["A"]);
  writeFileSync(fresh[0], whole);
  await pc.sync();
  assert.deepEqual(texts((await pc.doc("d_1")).content), ["changed"]);
});

test("while Draft is open on the Mac its vault is only read", async () => {
  const { mac, pc } = await pair();
  await rounds(2, mac, pc);
  await pc.add("d_pc", "From PC", [A]);
  await mac.add("d_mac", "From Mac", [B]);
  await pc.sync();
  const before = readFileSync(mac.vault.libraryPath, "utf8"), result = await mac.sync({ publishOnly: true });
  assert.ok(result.held > 0);
  assert.equal(readFileSync(mac.vault.libraryPath, "utf8"), before);
  await pc.sync();
  assert.ok((await pc.lib()).docs.d_mac);
  await mac.sync();
  assert.ok((await mac.lib()).docs.d_pc);
});

test("moves that form a circle and two notes for one day are untangled the same way everywhere", async () => {
  const { mac, pc } = await pair();
  for (const id of ["d_1", "d_2"]) await mac.add(id, id, [A]);
  await rounds(2, mac, pc);
  const patch = (id, change) => (l) => ({ ...l, docs: { ...l.docs, [id]: { ...l.docs[id], ...change } } });
  await mac.meta(patch("d_1", { parentDocId: "d_2" }));
  await pc.meta(patch("d_2", { parentDocId: "d_1" }));
  await mac.add("d_day1", "Day", [p("x", "mac")], { dailyDate: "2026-05-01" });
  await pc.add("d_day2", "Day", [p("y", "pc")], { dailyDate: "2026-05-01" });
  await rounds(4, mac, pc);
  const [a, b] = [await mac.lib(), await pc.lib()], parents = (l) => ["d_1", "d_2"].map((id) => l.docs[id].parentDocId ?? null);
  assert.deepEqual(parents(a), parents(b));
  assert.ok(parents(a).includes(null));
  assert.deepEqual(Object.values(b.docs).filter((m) => m.dailyDate).map((m) => m.id), ["d_day1"]);
  assert.ok(a.docs.d_day2 && b.docs.d_day2);
});

/* ---------- Random edits on three computers ---------- */

function random(seed) { let s = seed; return (n) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); }; }

test("three computers with random edits, restarts and partial syncs end up the same and lose nothing", async () => {
  for (let seed = 1; seed <= 12; seed++) {
    const pick = random(seed * 7919), shared = folder("shared"), key = newKey(), all = [];
    for (const name of ["aaaa", "bbbb", "cccc"]) all.push(await computer(name, shared, key));
    await all[0].add("d_0", "Shared", all.map((c) => p(`own_${c.name}`, "0")));
    await rounds(2, ...all);
    const latest = {}, inserted = new Set();
    let clock = Date.now();
    for (let step = 0; step < 45; step++) {
      const c = all[pick(3)], ids = Object.keys((await c.lib()).docs), id = ids[pick(ids.length)];
      clock += 1000;
      switch (pick(7)) {
        case 0: await c.edit("d_0", (d) => ({ content: { ...d.content, content: d.content.content.map((b) => (b.attrs.id === `own_${c.name}` ? p(b.attrs.id, String(step)) : b)) } }), clock); latest[c.name] = String(step); break;
        case 1: { const b = `ins_${step}`; inserted.add(b); await c.edit(id, (d) => ({ content: { ...d.content, content: d.content.content.toSpliced(pick(d.content.content.length + 1), 0, p(b, b)) } }), clock); break; }
        case 2: await c.edit(id, (d) => ({ content: { ...d.content, content: [...d.content.content].reverse() } }), clock); break;
        case 3: await c.edit(id, () => ({ title: `T${step}` }), clock); break;
        case 4: await c.add(`d_new${step}`, `N${step}`, [p(`n${step}`, "x")], pick(2) ? { parentDocId: id } : {}); break;
        case 5: await c.meta((l) => ({ ...l, docs: { ...l.docs, [id]: { ...l.docs[id], starred: !l.docs[id].starred, ...(pick(3) ? {} : { parentDocId: ids[pick(ids.length)] }) } } })); break;
        default: if (pick(4) === 0) c.restart(); await c.sync({ publishOnly: pick(4) === 0 });
      }
    }
    await rounds(5, ...all);
    const views = await Promise.all(all.map(async (c) => { const l = await c.lib(), docs = await Promise.all(Object.keys(l.docs).sort().map((id) => c.doc(id))); return encodeJSON({ docs, entities: [...libraryEntities(l)].sort(), meta: Object.values(l.docs).map((m) => [m.id, m.parentDocId ?? null, m.starred]).sort() }); }));
    assert.equal(views[1], views[0], `seed ${seed}`);
    assert.equal(views[2], views[0], `seed ${seed}`);
    for (const id of inserted) assert.ok(views[0].includes(`"${id}"`), `seed ${seed}: ${id} was lost`);
    const own = Object.fromEntries((await all[0].doc("d_0")).content.content.filter((b) => b.attrs.id.startsWith("own_")).map((b) => [b.attrs.id.slice(4), b.content[0].text]));
    for (const c of all) assert.equal(own[c.name], latest[c.name] ?? "0", `seed ${seed}: ${c.name}`);
    const seqs = await Promise.all(all.map((c) => c.store.readDevice(`dev_${c.name}`)));
    await rounds(1, ...all);
    assert.deepEqual((await Promise.all(all.map((c) => c.store.readDevice(`dev_${c.name}`)))).map((m) => m.seq), seqs.map((m) => m.seq), "a quiet vault publishes nothing");
  }
});
