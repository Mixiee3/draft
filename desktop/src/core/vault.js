// The vault on disk: plain files, written atomically and in order (Vault.swift, Trash.swift).
// Runs in the main process only. Same layout and rules as Draft for macOS, plus one safety rule: when a
// file changed on disk since this app last read or wrote it (a sync tool, another computer), the disk
// version is copied to backups/ before it is replaced.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { chatFile, readChat } from "./assistant.js";
import { encodeJSON } from "./json.js";
import { docDifferences, libraryDifferences, migrateDoc, migrateLibrary, NewerSchemaError } from "./migrations.js";

const DOC_ID = /^[A-Za-z0-9_-]{1,64}$/;
const ASSET_ID = /^[a-f0-9]{16,64}\.[a-z0-9]{1,10}$/;
const SNAPSHOT_NAME = /^(\d+)(?:\.([a-z-]+))?\.json$/;
export const SNAPSHOT_INTERVAL = 10 * 60_000;
export const SNAPSHOTS_KEPT = 30;

const digest = (data) => createHash("sha256").update(data).digest("hex");

async function readOrNull(file) {
  try { return await fs.readFile(file); } catch (e) { if (e.code === "ENOENT") return null; throw e; }
}

const HELD = ["EPERM", "EACCES", "EBUSY"], TRIES = 8, FIRST_WAIT_MS = 15;
/** Puts `from` in the place of `to`. Windows refuses while a virus scanner or sync tool has the file open, usually for a moment. */
export async function replaceFile(from, to, { rename = fs.rename, windows = process.platform === "win32" } = {}) {
  for (let i = 1; ; i++) {
    try { return await rename(from, to); } catch (e) { if (!windows || i === TRIES || !HELD.includes(e.code)) throw e; }
    await new Promise((r) => setTimeout(r, FIRST_WAIT_MS * 2 ** (i - 1)));
  }
}

export async function writeAtomic(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    const handle = await fs.open(tmp, "w");
    try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
    await replaceFile(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

export class Vault {
  #queue = Promise.resolve();
  #known = new Map(); // file → digest of what this app last read or wrote
  #locked;
  readOnlyReason;

  /** `locked` is a reason to write nothing at all, for as long as Draft runs. */
  constructor(dir, { locked = null } = {}) { this.dir = path.resolve(dir); this.#locked = locked; this.readOnlyReason = locked; }

  docPath(id) {
    if (!DOC_ID.test(id)) throw new Error("Invalid document id");
    return path.join(this.dir, "docs", `${id}.json`);
  }

  assetPath(name) {
    if (!ASSET_ID.test(name)) throw new Error("Invalid asset id");
    return path.join(this.dir, "assets", name);
  }

  historyDir(id) { this.docPath(id); return path.join(this.dir, "history", id); }
  get libraryPath() { return path.join(this.dir, "library.json"); }
  get indexPath() { return path.join(this.dir, "index", "index.json"); }

  /** Writes and the reads that depend on them run one after another. */
  #run(work) {
    const next = this.#queue.then(work);
    this.#queue = next.catch(() => {});
    return next;
  }

  drain() { return this.#queue; }
  /** Runs `work` on the files while nothing else is read or written. */
  exclusive(work) { return this.#run(() => work(this.dir)); }
  /** Forgets what was read before: the files were changed on purpose and the page loads them anew. */
  reopen() { this.readOnlyReason = this.#locked; this.#known.clear(); }
  /** From here on notes are only shown; repairs a person confirms still work. */
  openReadOnly(reason) { this.readOnlyReason = this.#locked ?? reason; }

  #assertWritable() { if (this.readOnlyReason) throw new Error(this.readOnlyReason); }

  async prepare() {
    if (this.readOnlyReason) return;
    await fs.mkdir(path.join(this.dir, "docs"), { recursive: true });
    await fs.mkdir(path.join(this.dir, "assets"), { recursive: true });
  }

  async #backup(name, data) {
    const stamp = new Date().toISOString().replace(/\.\d+Z$/, "Z").replaceAll(":", "-");
    const base = path.join(this.dir, "backups", `${stamp}-${name}`);
    let file = base;
    for (let i = 2; await readOrNull(file); i++) file = base.replace(/\.json$/, `.${i}.json`);
    await writeAtomic(file, data);
    return file;
  }

  async #read(file) {
    const data = await readOrNull(file);
    if (data) this.#known.set(file, digest(data));
    return data;
  }

  /** Replace a file, first keeping a copy of a version this app has never seen. */
  async #replace(file, text, name) {
    const disk = await readOrNull(file);
    let conflict = null;
    if (disk && digest(disk) !== this.#known.get(file) && !disk.equals(Buffer.from(text))) conflict = await this.#backup(`${name}.conflict.json`, disk);
    await writeAtomic(file, text);
    this.#known.set(file, digest(text));
    return conflict;
  }

  /** The library, or null on first run. Migrates older schemas after a check and a backup. */
  loadLibrary() {
    return this.#run(async () => {
      const data = await this.#read(this.libraryPath);
      if (!data) return null;
      const text = data.toString("utf8");
      let result;
      try { result = migrateLibrary(text); } catch (e) {
        if (e instanceof NewerSchemaError) this.readOnlyReason = e.message;
        else if (!this.readOnlyReason) {
          await this.#backup("library.unreadable.json", data);
          this.readOnlyReason = `library.json could not be read (${e.message}). A copy was saved in backups/.`;
        }
        throw e;
      }
      if (result.migrated && !this.readOnlyReason) await this.#commitLibraryMigration(text, result);
      return result.library;
    });
  }

  async #commitLibraryMigration(text, { library, from }) {
    const differences = [...libraryDifferences(text, library)];
    for (const id of Object.keys(library.docs)) {
      const raw = await readOrNull(this.docPath(id));
      if (raw) differences.push(...docDifferences(raw.toString("utf8"), migrateDoc(raw.toString("utf8")).doc));
    }
    if (differences.length) {
      this.readOnlyReason = `Draft did not update this vault because a check found a difference (${differences[0]}). Nothing was changed.`;
      throw new Error(this.readOnlyReason);
    }
    await this.#backup(`library.v${from}.json`, text);
    await this.#replace(this.libraryPath, encodeJSON(library, { pretty: true }), "library");
  }

  saveLibrary(library) {
    return this.#run(async () => {
      this.#assertWritable();
      return this.#replace(this.libraryPath, encodeJSON(library, { pretty: true }), "library");
    });
  }

  loadDoc(id) {
    return this.#run(async () => {
      const file = this.docPath(id);
      const data = await this.#read(file);
      if (!data) return null;
      try {
        const { doc, migrated, from } = migrateDoc(data.toString("utf8"));
        if (migrated && !this.readOnlyReason) {
          await this.#backup(`doc-${id}.v${from}.json`, data);
          await this.#replace(file, encodeJSON(doc), `doc-${id}`);
        }
        return doc;
      } catch (e) {
        if (e instanceof NewerSchemaError) this.readOnlyReason = e.message;
        throw e;
      }
    });
  }

  saveDoc(doc) {
    return this.#run(async () => {
      this.#assertWritable();
      const conflict = await this.#replace(this.docPath(doc.id), encodeJSON(doc), `doc-${doc.id}`);
      await this.#snapshot(doc);
      return conflict;
    });
  }

  /** Permanently remove a document and its versions. */
  purgeDoc(id) {
    return this.#run(async () => {
      this.#assertWritable();
      await fs.rm(this.docPath(id), { force: true });
      await fs.rm(this.historyDir(id), { recursive: true, force: true });
      this.#known.delete(this.docPath(id));
    });
  }

  /* ---------- Versions ---------- */

  async #listSnapshots(id) {
    let names = [];
    try { names = await fs.readdir(this.historyDir(id)); } catch (e) { if (e.code !== "ENOENT") throw e; }
    return names.map((name) => ({ name, m: SNAPSHOT_NAME.exec(name) })).filter((x) => x.m)
      .map(({ name, m }) => ({ name, savedAt: Number(m[1]), source: m[2] ?? "auto" }))
      .sort((a, b) => b.savedAt - a.savedAt);
  }

  async #snapshot(doc, { source = "auto", force = false, now = Date.now() } = {}) {
    const existing = await this.#listSnapshots(doc.id);
    const newest = existing[0];
    if (!force && newest && now - newest.savedAt < SNAPSHOT_INTERVAL) return false;
    const text = encodeJSON(doc);
    const dir = this.historyDir(doc.id);
    if (source === "auto" && newest && (await readOrNull(path.join(dir, newest.name)))?.toString("utf8") === text) return false;
    await writeAtomic(path.join(dir, source === "auto" ? `${now}.json` : `${now}.${source}.json`), text);
    const same = (await this.#listSnapshots(doc.id)).filter((s) => s.source === source);
    for (const old of same.slice(SNAPSHOTS_KEPT)) await fs.rm(path.join(dir, old.name), { force: true });
    return true;
  }

  snapshots(id) { return this.#run(() => this.#listSnapshots(id)); }
  snapshotNow(doc, source, now) { return this.#run(() => { this.#assertWritable(); return this.#snapshot(doc, { source, force: true, now }); }); }

  loadSnapshot(id, name) {
    return this.#run(async () => {
      if (!SNAPSHOT_NAME.test(name)) throw new Error("Invalid version name");
      return migrateDoc(await fs.readFile(path.join(this.historyDir(id), name), "utf8")).doc;
    });
  }

  /* ---------- Assets, index, export ---------- */

  putAsset(data, rawExt) {
    return this.#run(async () => {
      this.#assertWritable();
      const ext = String(rawExt ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10) || "bin";
      const name = `${digest(data).slice(0, 32)}.${ext}`;
      const file = this.assetPath(name);
      if (!(await readOrNull(file))) await writeAtomic(file, data);
      return name;
    });
  }

  loadIndex() {
    return this.#run(async () => {
      const data = await readOrNull(this.indexPath);
      try { return data ? JSON.parse(data.toString("utf8")) : null; } catch { return null; } // derived data: rebuilt when unreadable
    });
  }

  saveIndex(index) {
    return this.#run(async () => { if (!this.readOnlyReason) await writeAtomic(this.indexPath, JSON.stringify(index)); });
  }

  /* ---------- Assistant conversations ---------- */

  #chatPath(spaceId, provider) {
    if (!DOC_ID.test(spaceId)) throw new Error("Invalid space id");
    return path.join(this.dir, "assistant", chatFile(spaceId, provider));
  }
  loadChat(spaceId, provider) {
    return this.#run(async () => {
      const data = await readOrNull(this.#chatPath(spaceId, provider));
      let raw = null;
      try { raw = data && JSON.parse(data.toString("utf8")); } catch (e) { console.error("The Assistant's history could not be read:", e.message); }
      return readChat(raw, spaceId, provider);
    });
  }
  saveChat(chat) {
    return this.#run(async () => {
      this.#assertWritable();
      await writeAtomic(this.#chatPath(chat.spaceId, chat.provider), encodeJSON(readChat(chat, chat.spaceId, chat.provider), { pretty: true }));
    });
  }
  deleteChat(spaceId, provider) {
    return this.#run(async () => { this.#assertWritable(); await fs.rm(this.#chatPath(spaceId, provider), { force: true }); });
  }

  async size() {
    const names = await fs.readdir(this.dir, { recursive: true, withFileTypes: true });
    const sizes = await Promise.all(names.filter((n) => n.isFile()).map((n) => fs.stat(path.join(n.parentPath, n.name)).then((s) => s.size, () => 0)));
    return sizes.reduce((a, b) => a + b, 0);
  }

  /** Write an export into a new folder inside `parent`; never overwrites. */
  async writeExport(parent, name, { files, assets }) {
    let target = path.join(parent, name);
    for (let i = 2; await fs.stat(target).then(() => true, () => false); i++) target = path.join(parent, `${name} ${i}`);
    for (const f of files) {
      const dest = path.resolve(target, f.path);
      if (!dest.startsWith(target + path.sep)) throw new Error("Export path escapes the target folder");
      await writeAtomic(dest, f.content);
    }
    const missing = [];
    for (const a of new Set(assets)) {
      const data = await readOrNull(this.assetPath(a));
      if (data) await writeAtomic(path.join(target, "assets", a), data); else missing.push(a);
    }
    return { target, missing };
  }
}
