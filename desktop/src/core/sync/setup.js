// Turning sync on: which folder, which key, and who this computer is. Kept outside the vault, readable by the user only.
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { SyncEngine } from "./engine.js";
import { keyFromText, keyToText, newKey, SyncStore } from "./store.js";

export class SyncSetup {
  constructor({ dir, vault }) { Object.assign(this, { dir, vault, engine: null }); }
  get #file() { return path.join(this.dir, "sync.json"); }

  async config() {
    const text = await fs.readFile(this.#file, "utf8").catch((e) => { if (e.code === "ENOENT") return null; throw e; });
    if (!text) return null;
    try { return JSON.parse(text); } catch { throw new Error(`The sync settings in ${this.#file} are damaged. Turn sync off and on again.`); }
  }
  /** Creates a sync in `folder`, or joins the one that is there with its key. */
  async start({ folder, key: text, name }) {
    const there = await SyncStore.exists(folder);
    if (there && !text) throw new Error("This folder already holds a sync. Enter the sync key from your other computer.");
    if (!there && text) throw new Error("There is no Draft sync in this folder yet. If your sync tool is still copying, wait until it has finished.");
    const key = text ? keyFromText(text) : newKey(), store = new SyncStore(folder, key);
    await store.open();
    const device = `dev_${randomBytes(6).toString("hex")}`; // a new one each time: old version numbers are never reused
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    await fs.writeFile(this.#file, JSON.stringify({ folder, key: keyToText(key), device, name }, null, 2), { mode: 0o600 });
    this.engine = null;
    return this.config();
  }
  /** Forgets the sync on this computer. The notes here and the shared folder stay as they are. */
  async stop() { await fs.rm(this.#file, { force: true }); this.engine = null; }

  async open() {
    if (this.engine) return this.engine;
    const c = await this.config();
    if (!c) throw new Error("Sync is not set up on this computer.");
    if (!(await SyncStore.exists(c.folder))) throw new Error(`The sync folder ${c.folder} is not there. Is the drive or your sync tool connected?`);
    const store = new SyncStore(c.folder, keyFromText(c.key));
    await store.open();
    this.engine = new SyncEngine({ vault: this.vault, store, stateFile: path.join(this.dir, `state-${c.device}.json`), device: c.device, name: c.name });
    return this.engine;
  }
}
