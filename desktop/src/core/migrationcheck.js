// Tries an update of the vault's format in memory and reports what it would change; also the way back
// to the copies made before the last update (MigrationValidator.swift). Never writes.
import { promises as fs } from "node:fs";
import path from "node:path";
import { encodeJSON, isObject } from "./json.js";
import { docDifferences, libraryDifferences, migrateDoc, migrateLibrary } from "./migrations.js";
import { DOC_SCHEMA, LIBRARY_SCHEMA } from "./model.js";
import { listDir, readFileOrNull, readNote } from "./vaultcheck.js";

const COPY = /-(library|doc-([A-Za-z0-9_-]+))\.v(\d+)\.json$/;
const LIBRARY_STEPS = ["library 0 → 1: the document list becomes a table keyed by id; a default Space, folders and tabs are added", "library 1 → 2: every note and folder is placed in the Space that held it"];
const DOC_STEPS = ["document 0 → 1: schema number, appearance (style) and created/updated times are added"];
const LIBRARY_FIELDS = new Set(["schemaVersion", "docs", "folders", "space", "spaces", "tabs", "activeTabId", "expandedFolders", "settings", "userStyles"]);
const DOC_FIELDS = new Set(["schemaVersion", "id", "title", "content", "appearance", "createdAt", "updatedAt", "styleId"]);

const parse = (text) => { try { const raw = JSON.parse(text); return isObject(raw) ? raw : null; } catch { return null; } };
const schemaOf = (raw) => (Number.isInteger(raw.schemaVersion) ? raw.schemaVersion : 0);
const strangers = (raw, known, file) => Object.keys(raw).sort().filter((k) => !known.has(k)).map((k) => `${file}: ${k}`);

/** What a file in backups/ is a copy of, when it was made before an update. */
export function migrationCopy(name) {
  const m = COPY.exec(name);
  return m && { target: m[2] ? `docs/${m[2]}.json` : "library.json", docId: m[2] ?? null, schema: Number(m[3]) };
}

/** Migrates one note, writes it out as text and reads that back. */
function noteProblems(file, text) {
  try {
    const { doc } = migrateDoc(text), back = readNote(Buffer.from(encodeJSON(doc)));
    if (back.state !== "ok") return [`${file} can't be read back after migration`];
    const changed = back.doc.title !== (parse(text).title ?? "") ? [`${file}: title changed after writing`] : [];
    return [...changed, ...docDifferences(text, back.doc).map((d) => `${file}: ${d}`)];
  } catch (e) { return [`${file} can't be read (${e.message})`]; }
}
function libraryProblems(text) {
  try { return libraryDifferences(text, migrateLibrary(encodeJSON(migrateLibrary(text).library)).library); } catch (e) { return [`library.json can't be migrated (${e.message})`]; }
}

async function readNotes(dir) {
  const names = (await listDir(path.join(dir, "docs"))).filter((n) => n.endsWith(".json") && !n.startsWith("."));
  return Promise.all(names.map(async (n) => { const text = await fs.readFile(path.join(dir, "docs", n), "utf8"); return { file: `docs/${n}`, text, raw: parse(text) }; }));
}
const newer = (file, found, supported) => (found > supported ? [`${file} is schema ${found}; this Draft supports up to ${supported}. Update Draft; nothing was changed.`] : []);

export async function validateMigration(dir) {
  const blank = { ok: false, needsMigration: false, librarySchema: null, docSchemas: {}, expectedChanges: [], unknownFields: [], documents: 0 };
  const data = await readFileOrNull(path.join(dir, "library.json"));
  if (!data) return { ...blank, problems: ["library.json is missing"] };
  const text = data.toString("utf8"), raw = parse(text);
  if (!raw) return { ...blank, problems: ["library.json is not a JSON object"] };
  const notes = await readNotes(dir), readable = notes.filter((n) => n.raw), librarySchema = schemaOf(raw), schemas = readable.map((n) => schemaOf(n.raw));
  const docSchemas = schemas.reduce((all, s) => ({ ...all, [s]: (all[s] ?? 0) + 1 }), {});
  const waiting = schemas.filter((s) => s < DOC_SCHEMA).length, needsMigration = librarySchema < LIBRARY_SCHEMA || waiting > 0;
  const found = {
    ...blank, librarySchema, docSchemas, needsMigration, documents: notes.length,
    expectedChanges: [...LIBRARY_STEPS.slice(librarySchema), ...(waiting ? DOC_STEPS.map((s) => `${s} (${waiting} notes)`) : [])],
    unknownFields: [...strangers(raw, LIBRARY_FIELDS, "library.json"), ...readable.flatMap((n) => strangers(n.raw, DOC_FIELDS, n.file))],
  };
  const early = [...newer("library.json", librarySchema, LIBRARY_SCHEMA), ...notes.flatMap((n) => (n.raw ? newer(n.file, schemaOf(n.raw), DOC_SCHEMA) : [`${n.file} is not a JSON object`]))];
  const problems = early.length ? early : [...libraryProblems(text), ...notes.flatMap((n) => noteProblems(n.file, n.text))];
  return { ...found, ok: !problems.length, problems };
}

/** Puts the newest copy from before an update of each file back. */
export async function rollbackPlan(dir) {
  const files = {}, steps = [];
  for (const name of (await listDir(path.join(dir, "backups"))).reverse()) {
    const copy = migrationCopy(name);
    if (!copy || files[copy.target]) continue;
    files[copy.target] = await fs.readFile(path.join(dir, "backups", name));
    steps.push(`${copy.target}: put back the schema ${copy.schema} copy from ${name}.`);
  }
  return { files, steps, rollbacks: [], fixes: [] };
}
