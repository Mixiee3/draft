// Knows whether Draft ended by itself last time: a file outside the vault that a normal quit takes away.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isObject } from "./json.js";

export class Session {
  #started = Date.now();
  constructor(dir, version) { this.file = path.join(dir, "session.json"); this.version = version; }

  #write(lastSaveAt) {
    try { mkdirSync(path.dirname(this.file), { recursive: true }); writeFileSync(this.file, JSON.stringify({ startedAt: this.#started, lastSaveAt, version: this.version })); } catch (e) { console.error("Could not write the session file:", e.message); }
  }
  /** What a session that never ended left behind, or null. Marks this one as running. */
  begin() {
    let left = null;
    try { const raw = JSON.parse(readFileSync(this.file, "utf8")); if (isObject(raw)) left = raw; } catch { /* the last one ended normally */ }
    this.#write(null);
    return left;
  }
  saved(at = Date.now()) { this.#write(at); }
  end() { rmSync(this.file, { force: true }); }
}
