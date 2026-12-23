// The shared folder. Everything in it is encrypted; any tool may carry it between computers.
//   vault.json          which vault this is, and a check that a key fits
//   devices/<id>.bin    what one computer has; only that computer writes it
//   objects/<ab>/<name> one version of one entry, or one attachment; never changed once written
// AES-256-GCM with a fresh key per file (HKDF-SHA256 from the sync key and a random salt). Names are HMACs, so
// they reveal nothing. The file's own name is authenticated with it: files cannot be swapped for each other.
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { writeAtomic } from "../vault.js";

export const STORE_VERSION = 1;
const FOLDER = "Draft Sync", KEY_BYTES = 32, SUM_BYTES = 2, SALT = 32, NONCE = 12, TAG = 16, MAX_PLAIN = 256 * 1024 * 1024;
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford: no I, L, O or U
const DEVICE = /^[a-z0-9_]{4,64}$/, CHECK = "draft-sync";

const checksum = (key) => createHash("sha256").update("draft-sync-key").update(key).digest().subarray(0, SUM_BYTES);
export const newKey = () => randomBytes(KEY_BYTES);
/** The key as text to copy or type, with a checksum that catches typing mistakes. */
export function keyToText(key) {
  let bits = [...Buffer.concat([key, checksum(key)])].map((b) => b.toString(2).padStart(8, "0")).join("");
  bits = bits.padEnd(Math.ceil(bits.length / 5) * 5, "0");
  return bits.match(/.{5}/g).map((b) => ALPHABET[Number.parseInt(b, 2)]).join("").match(/.{1,5}/g).join("-");
}
export function keyFromText(text) {
  const chars = [...text.toUpperCase().replace(/[\s-]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0")].map((c) => ALPHABET.indexOf(c));
  const length = KEY_BYTES + SUM_BYTES, wrong = new Error("This is not a complete sync key. Copy it again from the other computer.");
  if (chars.includes(-1) || chars.length !== Math.ceil((length * 8) / 5)) throw wrong;
  const bits = chars.map((c) => c.toString(2).padStart(5, "0")).join("");
  const bytes = Buffer.from(bits.match(/.{8}/g).slice(0, length).map((b) => Number.parseInt(b, 2)));
  const key = bytes.subarray(0, KEY_BYTES);
  if (!timingSafeEqual(checksum(key), bytes.subarray(KEY_BYTES))) throw wrong;
  return key;
}

const readOrNull = (file) => fs.readFile(file).catch((e) => { if (["ENOENT", "ENOTDIR"].includes(e.code)) return null; throw e; });

export class SyncStore {
  #files; #names;
  constructor(folder, key) {
    this.dir = path.basename(folder) === FOLDER ? folder : path.join(folder, FOLDER);
    this.#files = Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), "draft-files-v1", KEY_BYTES));
    this.#names = Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), "draft-names-v1", KEY_BYTES));
  }
  static exists(folder) { return readOrNull(path.join(new SyncStore(folder, Buffer.alloc(KEY_BYTES)).dir, "vault.json")).then((d) => d !== null); }

  nameOf(content) { return createHmac("sha256", this.#names).update(content).digest("hex"); }
  assetName(id) { return this.nameOf(`asset:${id}`); }

  #keyFor(salt) { return Buffer.from(hkdfSync("sha256", this.#files, salt, "draft-file-v1", KEY_BYTES)); }
  #seal(name, plain) {
    const salt = randomBytes(SALT), nonce = randomBytes(NONCE), cipher = createCipheriv("aes-256-gcm", this.#keyFor(salt), nonce);
    cipher.setAAD(Buffer.from(name));
    const body = Buffer.concat([cipher.update(gzipSync(plain)), cipher.final()]);
    return Buffer.concat([Buffer.from([STORE_VERSION]), salt, nonce, cipher.getAuthTag(), body]);
  }
  #open(name, data) {
    if (data.length < 1 + SALT + NONCE + TAG) throw new Error("incomplete file");
    if (data[0] !== STORE_VERSION) throw new Error("written by a newer Draft");
    let at = 1;
    const take = (n) => data.subarray(at, (at += n));
    const salt = take(SALT), nonce = take(NONCE), tag = take(TAG);
    const decipher = createDecipheriv("aes-256-gcm", this.#keyFor(salt), nonce, { authTagLength: TAG });
    decipher.setAAD(Buffer.from(name));
    decipher.setAuthTag(tag);
    return gunzipSync(Buffer.concat([decipher.update(data.subarray(at)), decipher.final()]), { maxOutputLength: MAX_PLAIN });
  }

  /** Creates the store, or checks that the key belongs to the one that is there. Returns true when created. */
  async open() {
    const file = path.join(this.dir, "vault.json"), found = await readOrNull(file);
    if (!found) {
      const header = { format: CHECK, version: STORE_VERSION, minReader: STORE_VERSION, id: `v_${randomBytes(8).toString("hex")}` };
      await writeAtomic(file, JSON.stringify({ ...header, check: this.#seal(header.id, CHECK).toString("base64") }, null, 2));
      return true;
    }
    let header;
    try { header = JSON.parse(found.toString("utf8")); } catch { throw new Error("The sync folder is not complete yet. Wait until your sync tool has finished."); }
    if (header.format !== CHECK) throw new Error("This folder does not hold a Draft sync.");
    if (header.minReader > STORE_VERSION) throw new Error("This sync was made by a newer Draft. Update Draft on this computer first.");
    let fits = false;
    try { fits = this.#open(header.id, Buffer.from(header.check, "base64")).toString() === CHECK; } catch { /* a wrong key cannot open it */ }
    if (!fits) throw new Error("This sync key does not belong to this folder.");
    return false;
  }

  /* ---------- Objects ---------- */

  #objectPath(name) { return path.join(this.dir, "objects", name.slice(0, 2), name); }
  async list() {
    const names = new Set();
    for (const d of await fs.readdir(path.join(this.dir, "objects")).catch(() => [])) for (const n of await fs.readdir(path.join(this.dir, "objects", d)).catch(() => [])) if (/^[a-f0-9]{64}$/.test(n)) names.add(n);
    return names;
  }
  write(name, plain) { return writeAtomic(this.#objectPath(name), this.#seal(name, plain)); }
  /** The content, or null when it has not arrived yet (or only partly). */
  async read(name) {
    const data = await readOrNull(this.#objectPath(name));
    if (!data) return null;
    try { return this.#open(name, data); } catch (e) { console.error(`Sync file ${name.slice(0, 12)} could not be read:`, e.message); return null; }
  }
  /** Removes versions nobody refers to any more, once they are old enough that no computer is still sending them. */
  async clean(needed, olderThan) {
    let removed = 0;
    for (const name of await this.list()) {
      if (needed.has(name)) continue;
      const stat = await fs.stat(this.#objectPath(name)).catch(() => null);
      if (!stat || stat.mtimeMs > olderThan) continue;
      await fs.rm(this.#objectPath(name), { force: true });
      removed++;
    }
    return removed;
  }

  /* ---------- Computers ---------- */

  writeDevice(id, manifest) { return writeAtomic(path.join(this.dir, "devices", `${id}.bin`), this.#seal(`device:${id}`, JSON.stringify(manifest))); }
  async readDevice(id) {
    const data = await readOrNull(path.join(this.dir, "devices", `${id}.bin`));
    if (!data) return null;
    try {
      const manifest = JSON.parse(this.#open(`device:${id}`, data).toString("utf8"));
      return manifest.device === id && Number.isInteger(manifest.seq) ? manifest : null;
    } catch (e) { console.error(`Sync list of ${id} could not be read:`, e.message); return null; }
  }
  /** Conflict copies made by sync tools have other names, so they are never read. */
  async devices() {
    const names = await fs.readdir(path.join(this.dir, "devices")).catch(() => []);
    return names.filter((n) => n.endsWith(".bin")).map((n) => n.slice(0, -4)).filter((n) => DEVICE.test(n)).sort();
  }
}
