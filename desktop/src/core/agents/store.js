// Proposals and the activity list on disk: <vault>/agent-requests (docs/FORMAT.md). Used by the app and the MCP server.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { encodeJSON } from "../json.js";
import { DOC_SCHEMA, LIBRARY_SCHEMA, normalizeLibrary } from "../model.js";
import { writeAtomic } from "../vault.js";
import { AgentError, refuse } from "./edits.js";

const REQUEST = /^request_[A-Za-z0-9_-]{1,64}$/, DOC = /^[A-Za-z0-9_-]{1,64}$/;
const MOST_BYTES = 150_000, LOG_BYTES = 400_000, LOG_KEPT = 1_000;
const sha = (text) => createHash("sha256").update(text).digest("hex");
const missing = (e) => { if (e.code === "ENOENT") return null; throw e; };

export const revisionOf = (doc) => sha(encodeJSON(doc));
/** What a new note or folder depends on: the Spaces and folders that exist. */
export const libraryRevision = (lib) => sha([...lib.spaces.map((s) => `s:${s.id}`).sort(), ...lib.folders.map((f) => `f:${f.id}:${f.spaceId ?? ""}`).sort()].join("\n"));

/** Reads the vault without ever migrating or writing it. */
export class AgentStore {
  #settled = new Set(); // proposals that are decided never change again
  constructor(vaultDir) { this.vault = path.resolve(vaultDir); this.dir = path.join(this.vault, "agent-requests"); }

  async library() {
    const text = await fs.readFile(path.join(this.vault, "library.json"), "utf8").catch(missing);
    if (text === null) refuse(`Draft's vault is not available at ${this.vault}.`);
    const raw = JSON.parse(text);
    if (raw.schemaVersion !== LIBRARY_SCHEMA) refuse("This Draft vault schema is not supported here. Open it in Draft first.");
    return normalizeLibrary(raw);
  }
  async doc(id) {
    if (!DOC.test(id ?? "")) refuse("Invalid document ID.");
    const text = await fs.readFile(path.join(this.vault, "docs", `${id}.json`), "utf8").catch(missing);
    if (text === null) refuse("The document file is missing.");
    const doc = JSON.parse(text);
    if (doc.id !== id || doc.schemaVersion !== DOC_SCHEMA) refuse("The document can't be read by this version. Open it in Draft first.");
    return doc;
  }

  #file(id) { if (!REQUEST.test(id ?? "")) refuse("Invalid request ID."); return path.join(this.dir, `${id}.json`); }
  async save(proposal) {
    const text = encodeJSON(proposal);
    if (Buffer.byteLength(text) > MOST_BYTES) refuse("The proposal is too large.");
    await writeAtomic(this.#file(proposal.id), text);
  }
  async load(id) {
    const text = await fs.readFile(this.#file(id), "utf8").catch(missing);
    if (text === null) refuse("There is no such request.");
    if (Buffer.byteLength(text) > MOST_BYTES) refuse("The proposal is too large.");
    return JSON.parse(text);
  }
  async pending() {
    const names = (await fs.readdir(this.dir).catch(missing)) ?? [], out = [];
    for (const id of names.filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5)).filter((n) => REQUEST.test(n) && !this.#settled.has(n))) {
      const p = await this.load(id).catch((e) => { console.warn(`Agent request ${id}:`, e.message); return null; });
      if (p?.status === "pending" && p.id === id) out.push(p); else this.#settled.add(id);
    }
    return out.sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Tool, note and time only, never text. */
  get #log() { return path.join(this.dir, "activity.jsonl"); }
  async record(entry) {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.appendFile(this.#log, `${JSON.stringify(entry)}\n`);
    if ((await fs.stat(this.#log)).size > LOG_BYTES) await writeAtomic(this.#log, (await this.activity()).slice(-LOG_KEPT).map((e) => `${JSON.stringify(e)}\n`).join(""));
  }
  async activity() {
    const text = (await fs.readFile(this.#log, "utf8").catch(missing)) ?? "";
    return text.split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); // a line may be half written
  }
  clearActivity() { return fs.rm(this.#log, { force: true }); }
}
export { AgentError };
