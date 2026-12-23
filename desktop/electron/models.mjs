// Downloaded files kept outside the vault: the Assistant's models and updates. A download is checked against its published checksum before it is used.
import { createHash } from "node:crypto";
import { createWriteStream, statSync } from "node:fs";
import { mkdir, rm, statfs } from "node:fs/promises";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { replaceFile } from "../src/core/vault.js";

const SPARE = 256 * 2 ** 20, GB = 1e9;

export class ModelStore {
  #abort = null;
  constructor(dir) { this.dir = dir; this.progress = null; }
  path(model) { return path.join(this.dir, model.file); }
  installed(model) { try { return statSync(this.path(model)).size === model.bytes; } catch { return false; } }
  remove(model) { return rm(this.path(model), { force: true }); }
  cancel() { this.#abort?.abort(); }

  /** A plain request for the published file; it carries nothing about the notes. Returns false when cancelled. */
  async download(model, onProgress) {
    if (this.#abort) throw new Error("A download is already running.");
    const abort = this.#abort = new AbortController(), partial = `${this.path(model)}.partial`;
    this.progress = 0;
    try {
      await mkdir(this.dir, { recursive: true });
      const disk = await statfs(this.dir);
      if (disk.bavail * disk.bsize < model.bytes + SPARE) throw new Error(`Not enough free disk space: the download needs ${(model.bytes / GB).toFixed(1)} GB.`);
      const response = await fetch(model.url, { signal: abort.signal });
      if (!response.ok) throw new Error(`The download server answered with HTTP ${response.status}. Try again later.`);
      const hash = createHash("sha256");
      let size = 0;
      const count = new Transform({ transform: (chunk, _encoding, next) => {
        size += chunk.length;
        if (size > model.bytes) { next(new Error("The download is larger than the published file.")); return; }
        hash.update(chunk);
        this.progress = size / model.bytes;
        onProgress(this.progress);
        next(null, chunk);
      } });
      await pipeline(response.body, count, createWriteStream(partial), { signal: abort.signal });
      if (size !== model.bytes) throw new Error("The download was incomplete. Try again.");
      if (hash.digest("hex") !== model.sha256) throw new Error("The downloaded file did not match the published checksum, so it was deleted. Try again.");
      await replaceFile(partial, this.path(model));
      return true;
    } catch (e) {
      await rm(partial, { force: true });
      if (abort.signal.aborted) return false;
      throw e;
    } finally { this.#abort = null; this.progress = null; }
  }
}
