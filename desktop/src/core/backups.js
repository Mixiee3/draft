// What Draft keeps for recovery, as one list: note versions in history/ and everything in backups/ (BackupCatalog.swift).
// Also the list of attachments with the notes that use them. Reads only; restoring goes through a journaled repair.
import { promises as fs } from "node:fs";
import path from "node:path";
import { docStats, plainText } from "./blocks.js";
import { assetNames } from "./importing.js";
import { migrateLibrary } from "./migrations.js";
import { migrationCopy } from "./migrationcheck.js";
import { sizeText } from "./text.js";
import { journals, listDir, readFileOrNull, readNote, readVault } from "./vaultcheck.js";

const DAY_MS = 86_400_000, CLEANUP_DAYS = 30, LISTED = 6, LINES = 4, LINE_CHARS = 140;
const VERSION = /^(\d+)(?:\.([a-z-]+))?\.json$/;
const SOURCES = { auto: "Automatic", manual: "Saved by you", "before-restore": "Before a restore" };
const STATES = { done: "Applied", undone: "Undone", rolledBack: "Rolled back (nothing changed)", writing: "Interrupted" };
const inVault = (dir, item) => path.join(dir, ...item.path.split("/"));

async function sizeOf(file) {
  const info = await fs.stat(file);
  if (!info.isDirectory()) return { bytes: info.size, isFolder: false, at: info.mtimeMs };
  const inner = (await fs.readdir(file, { recursive: true, withFileTypes: true })).filter((e) => e.isFile());
  const sizes = await Promise.all(inner.map((e) => fs.stat(path.join(e.parentPath, e.name)).then((s) => s.size)));
  return { bytes: sizes.reduce((a, b) => a + b, 0), isFolder: true, at: info.mtimeMs };
}

/* ---------- The list ---------- */

async function versionItems(dir) {
  const notes = (await listDir(path.join(dir, "history"))).filter((n) => !n.startsWith("."));
  return (await Promise.all(notes.map(async (docId) => {
    const names = (await listDir(path.join(dir, "history", docId))).filter((n) => VERSION.test(n));
    return Promise.all(names.map(async (name) => {
      const [, at, source = "auto"] = VERSION.exec(name), { bytes } = await sizeOf(path.join(dir, "history", docId, name));
      return { path: `history/${docId}/${name}`, kind: "version", source: SOURCES[source] ?? SOURCES.auto, at: Number(at), bytes, docId, isFolder: false, state: null };
    }));
  }))).flat();
}

function describe(name, journal) {
  if (journal) return { kind: "change", source: journal.summary, state: journal.state, at: journal.startedAt };
  if (name.startsWith("unused-")) return { kind: "unusedFiles", source: "Unused files moved out of assets/" };
  if (name.includes(".unreadable.")) return { kind: "unreadableCopy", source: "Copy of a file Draft couldn't read" };
  const copy = migrationCopy(name);
  return copy ? { kind: "migration", source: `Before updating ${copy.target} from schema ${copy.schema}`, docId: copy.docId } : { kind: "other", source: "Backup" };
}

/** Every backup, newest first. */
export async function listBackups(dir) {
  const known = new Map((await journals(dir)).map((j) => [j.folder, j.journal]));
  const names = (await listDir(path.join(dir, "backups"))).filter((n) => !n.startsWith("."));
  const kept = await Promise.all(names.map(async (name) => ({ path: `backups/${name}`, docId: null, state: null, ...(await sizeOf(path.join(dir, "backups", name))), ...describe(name, known.get(name)) })));
  return [...(await versionItems(dir)), ...kept].sort((a, b) => b.at - a.at);
}

/* ---------- Health and contents ---------- */

const readsAsLibrary = (data) => { try { return migrateLibrary(data.toString("utf8")).library; } catch { return null; } };

/** Reads every copy that should be a note or a library and names the ones that can't be read. */
export async function backupHealth(dir, items) {
  const unreadable = [];
  for (const i of items.filter((x) => !x.isFolder && x.path.endsWith(".json") && x.kind !== "unreadableCopy")) {
    const data = await readFileOrNull(inVault(dir, i));
    const ok = data && (i.path.includes("library") ? readsAsLibrary(data) : readNote(data).state === "ok");
    if (!ok) unreadable.push(i.path);
  }
  const versions = new Set(items.filter((i) => i.kind === "version").map((i) => i.docId));
  return { items: items.length, bytes: items.reduce((n, i) => n + i.bytes, 0), unreadable, oldest: items.at(-1)?.at ?? null, notesWithVersions: versions.size };
}

const listed = (names) => names.slice(0, LISTED).map((n) => `• ${n}`);
function notePreview(data) {
  const note = data && readNote(data);
  if (note?.state !== "ok") return ["This copy can't be read."];
  const { words, blocks } = docStats(note.doc.content), lines = plainText(note.doc.content).split("\n").filter(Boolean).slice(0, LINES);
  return [`“${note.doc.title || "Untitled"}” · ${words} word${words === 1 ? "" : "s"} · ${blocks} block${blocks === 1 ? "" : "s"}`, ...lines.map((l) => l.slice(0, LINE_CHARS))];
}

/** A few lines that say what a backup holds. */
export async function previewBackup(dir, item) {
  if (item.kind === "change") {
    const { journal: j } = (await journals(dir)).find((x) => `backups/${x.folder}` === item.path) ?? {};
    return j ? [`${STATES[j.state] ?? j.state} · ${j.touched.length} files saved, ${j.created.length} created`, ...listed(j.touched)] : [];
  }
  if (item.kind === "unusedFiles") { const names = await listDir(inVault(dir, item)); return [`${names.length} files`, ...listed(names)]; }
  if (item.isFolder) return [sizeText(item.bytes)];
  const data = await readFileOrNull(inVault(dir, item));
  if (item.docId) return notePreview(data);
  if (!item.path.includes("library") || !data) return [sizeText(item.bytes)];
  const library = readsAsLibrary(data);
  return [library ? `Library with ${Object.keys(library.docs).length} notes and ${library.folders.length} folders` : `${sizeText(item.bytes)}, not readable as a library`];
}

/* ---------- Restoring and cleaning up ---------- */

/** The files a copy from before an update, or a folder of moved attachments, would put back. */
export async function planRestore(dir, item) {
  const none = { rollbacks: [], fixes: [] };
  if (item.kind === "migration") return { ...none, files: { [migrationCopy(path.posix.basename(item.path)).target]: await fs.readFile(inVault(dir, item)) } };
  if (item.kind !== "unusedFiles") throw new Error("This backup can't be restored automatically. Open its folder instead.");
  const present = new Set(await listDir(path.join(dir, "assets"))), names = (await listDir(inVault(dir, item))).filter((n) => !present.has(n));
  return { ...none, files: Object.fromEntries(await Promise.all(names.map(async (n) => [`assets/${n}`, await fs.readFile(path.join(inVault(dir, item), n))]))) };
}

/** Backups older than `days`; never the newest version of a note or a change that was interrupted. */
export function cleanupCandidates(items, { days = CLEANUP_DAYS, now = Date.now() } = {}) {
  const newest = new Map();
  for (const i of items) if (i.kind === "version") newest.set(i.docId, Math.max(newest.get(i.docId) ?? 0, i.at));
  return items.filter((i) => i.at < now - days * DAY_MS && i.state !== "writing" && !(i.kind === "version" && newest.get(i.docId) === i.at));
}

/** Full paths of the chosen backups, which must be in the list. */
export function trashPaths(dir, items, chosen) {
  const known = new Map(items.map((i) => [i.path, i]));
  return chosen.map((name) => {
    const item = known.get(name);
    if (!item) throw new Error(`${name} is not a backup.`);
    if (item.state === "writing") throw new Error(`${name} belongs to an interrupted change. Roll it back first.`);
    return inVault(dir, item);
  });
}

/* ---------- Attachments ---------- */

const KINDS = { pdf: "PDF", mp4: "Video", mov: "Video", m4v: "Video", mp3: "Audio", m4a: "Audio", wav: "Audio", aac: "Audio", zip: "Archive" };
const PICTURES = ["png", "jpg", "jpeg", "gif", "webp", "heic", "tiff"];
export function assetKind(name) {
  const ext = path.extname(name).slice(1).toLowerCase();
  if (PICTURES.includes(ext)) return `Image (${ext.toUpperCase()})`;
  return KINDS[ext] ?? (ext ? `${ext.toUpperCase()} file` : "File");
}

/** Every attachment, missing ones first, then the largest. */
export async function assetList(dir) {
  const v = await readVault(dir), users = new Map(), here = new Set(v.assets);
  for (const [id, n] of v.notes) if (n.state === "ok") for (const a of assetNames([n.doc])) users.set(a, [...(users.get(a) ?? []), id]);
  const list = await Promise.all([...new Set([...here, ...users.keys()])].map(async (name) => {
    const by = users.get(name) ?? [], times = by.map((id) => v.library?.docs[id]?.updatedAt).filter(Boolean);
    const bytes = here.has(name) ? (await fs.stat(path.join(dir, "assets", name))).size : 0;
    return { name, status: here.has(name) ? (by.length ? "used" : "unused") : "missing", kind: assetKind(name), bytes, users: by, lastUsed: times.length ? Math.max(...times) : null };
  }));
  return list.sort((a, b) => a.status.localeCompare(b.status) || b.bytes - a.bytes);
}
