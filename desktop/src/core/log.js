// A small local log for troubleshooting: events and errors with ids and counts, never note text or titles.
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import path from "node:path";

const LIMIT_BYTES = 1_000_000, TAIL = 200;

export class DraftLog {
  constructor(dir, { limit = LIMIT_BYTES } = {}) { this.dir = dir; this.file = path.join(dir, "draft.log"); this.limit = limit; }

  write(event) {
    try {
      mkdirSync(this.dir, { recursive: true });
      if ((statSync(this.file, { throwIfNoEntry: false })?.size ?? 0) > this.limit) renameSync(this.file, path.join(this.dir, "draft.1.log"));
      appendFileSync(this.file, `${new Date().toISOString()} ${String(event).replace(/\s*\n\s*/g, " ")}\n`);
    } catch (e) { console.error("Could not write the log:", e.message); }
  }
  tail(lines = TAIL) {
    try { return readFileSync(this.file, "utf8").split("\n").filter(Boolean).slice(-lines); } catch (e) { if (e.code !== "ENOENT") console.error("Could not read the log:", e.message); return []; }
  }
}
