// Vault Check: reads a vault without changing it and reports what is inconsistent (VaultCheck.swift).
import { promises as fs } from "node:fs";
import path from "node:path";
import { BLOCK_TYPES, walk } from "./blocks.js";
import { assetNames } from "./importing.js";
import { migrateDoc, migrateLibrary, NewerSchemaError } from "./migrations.js";
import { INDEX_VERSION } from "./vaultindex.js";
import { sizeText } from "./text.js";

const RANK = { critical: 2, warning: 1, info: 0 };
const issue = (kind, severity, subject, title, detail, { repair = null, docId = null } = {}) => ({ id: `${kind}:${subject}`, kind, severity, subject, title, detail, repair, docId });
const isHidden = (name) => name.startsWith(".");
export const when = (ms) => new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
export const listDir = async (dir) => { try { return (await fs.readdir(dir)).sort(); } catch (e) { if (["ENOENT", "ENOTDIR"].includes(e.code)) return []; throw e; } };
export const readFileOrNull = async (file) => { try { return await fs.readFile(file); } catch (e) { if (["ENOENT", "ENOTDIR"].includes(e.code)) return null; throw e; } };

/** A note file as it is on disk; `raw` keeps its block ids exactly as stored. */
export function readNote(data) {
  let json;
  try { json = JSON.parse(data.toString("utf8")); } catch { return { state: "malformed", why: "The file is not valid JSON." }; }
  try { return { state: "ok", doc: migrateDoc(data.toString("utf8")).doc, raw: json.content }; } catch (e) { return { state: e instanceof NewerSchemaError ? "newer" : "unreadable", why: e.message }; }
}

export async function newestVersion(dir, id) {
  const times = (await listDir(path.join(dir, "history", id))).map((name) => ({ name, at: Number(/^(\d+)(\.[a-z-]+)?\.json$/.exec(name)?.[1]) })).filter((v) => v.at).sort((a, b) => b.at - a.at);
  for (const v of times) {
    const data = await readFileOrNull(path.join(dir, "history", id, v.name)), note = data && readNote(data);
    if (note?.state === "ok") return { savedAt: v.at, doc: note.doc };
  }
  return null;
}

/** Folders in backups/ that may hold attachments moved out of the vault. */
export const movedAssetDirs = async (dir) => (await listDir(path.join(dir, "backups"))).filter((n) => /^(unused|repair)-/.test(n))
  .map((n) => path.join(dir, "backups", n, ...(n.startsWith("repair-") ? ["files", "assets"] : [])));

export async function journals(dir) {
  const all = await Promise.all((await listDir(path.join(dir, "backups"))).map(async (name) => {
    const data = await readFileOrNull(path.join(dir, "backups", name, "journal.json"));
    try { return data && { folder: name, journal: JSON.parse(data.toString("utf8")) }; } catch { return null; } // not a journal Draft can use
  }));
  return all.filter(Boolean);
}

export async function readVault(dir) {
  const libraryData = await readFileOrNull(path.join(dir, "library.json"));
  let library = null, libraryError = null;
  try { library = libraryData && migrateLibrary(libraryData.toString("utf8")).library; } catch (e) { libraryError = e; }
  const names = await listDir(path.join(dir, "docs")), notes = new Map();
  for (const name of names.filter((n) => n.endsWith(".json") && !isHidden(n))) notes.set(name.slice(0, -5), readNote(await fs.readFile(path.join(dir, "docs", name))));
  return { dir, library, libraryError, notes, leftovers: names.filter((n) => !n.endsWith(".json") || isHidden(n)), assets: (await listDir(path.join(dir, "assets"))).filter((n) => !isHidden(n)) };
}

const titleIn = (v, id) => v.library?.docs[id]?.title || v.notes.get(id)?.doc?.title || id;

function libraryIssues({ libraryError: e }) {
  if (!e) return [];
  if (e instanceof NewerSchemaError) return [issue("libraryNewer", "critical", "library.json", "The library was written by a newer Draft", `${e.message} Nothing will be changed.`)];
  return [issue("libraryUnreadable", "critical", "library.json", "The library can't be read", `library.json: ${e.message}. Your notes are separate files and are not affected.`, { repair: "Rebuild library.json from the note files, keeping folders and settings from the newest readable library backup." })];
}

function repeatedIds(raw) {
  const seen = new Set(), twice = new Set();
  walk(raw, (n) => { const id = BLOCK_TYPES.has(n.type) && n.attrs?.id; if (id) (seen.has(id) ? twice : seen).add(id); });
  return [...twice];
}

async function noteIssue(v, id, note) {
  const about = { docId: id }, title = titleIn(v, id), file = `docs/${id}.json`;
  if (note.state === "newer") return [issue("docNewer", "warning", id, `“${title}” was written by a newer Draft`, note.why, about)];
  if (note.state !== "ok") {
    const version = await newestVersion(v.dir, id);
    const repair = version && `Restore it from the version of ${when(version.savedAt)}; the damaged file is kept in the repair backup.`;
    return [issue(note.state === "malformed" ? "docMalformed" : "docUnreadable", "critical", id, `“${title}” is damaged`, `${file}: ${note.why}${version ? "" : " No earlier version exists; the file is left as it is."}`, { ...about, repair })];
  }
  const out = [], twice = repeatedIds(note.raw), taken = [...v.notes].some(([other, n]) => other !== id && n.doc?.id === note.doc.id) || v.notes.has(note.doc.id);
  if (twice.length) out.push(issue("blockIdDuplicate", "warning", id, `“${title}” has repeated block ids`, `${twice.length} block ids are used twice. Links to those blocks can land on the wrong one.`, { ...about, repair: `Give the later copies new ids in ${file}; the first copy keeps its id, so existing links still work.` }));
  if (note.doc.id !== id) out.push(issue(taken ? "docIdDuplicate" : "docIdMismatch", "warning", id, taken ? `Two note files claim the id ${note.doc.id}` : "A note's id doesn't match its file name", `${file} says its id is ${note.doc.id}.`, { ...about, repair: `Set the id inside ${file} to ${id}, matching its file name.` }));
  return out;
}

async function entryIssues(v, synced) {
  if (!v.library) return [];
  const { docs, folders } = v.library, out = [];
  for (const [id, m] of Object.entries(docs).sort(([a], [b]) => a.localeCompare(b))) {
    const name = `“${m.title || id}”`, about = { docId: id };
    if (!v.notes.has(id)) {
      const version = await newestVersion(v.dir, id);
      out.push(issue("docMissing", "warning", id, `${name} has no note file`, `The library lists it but docs/${id}.json is missing.`, { ...about, repair: version ? `Recreate docs/${id}.json from the version of ${when(version.savedAt)}.` : synced ? null : "Remove the entry from library.json (it stays in the repair backup)." }));
    }
    if (m.parentDocId && !docs[m.parentDocId]) out.push(issue("parentMissing", "warning", id, `${name} is a nested page whose parent is gone`, `Its parent ${m.parentDocId} is not in the library.`, { ...about, repair: "Make it a top-level note in library.json." }));
    if (m.folderId && !folders.some((f) => f.id === m.folderId)) out.push(issue("folderMissing", "warning", id, `${name} is in a folder that no longer exists`, `Folder ${m.folderId} is missing.`, { ...about, repair: "Move it to Unsorted in library.json." }));
  }
  for (const [id, note] of v.notes) {
    if (!docs[id]) out.push(issue("docUnlisted", "warning", id, `“${titleIn(v, id)}” isn't in the library`, `docs/${id}.json exists but the library doesn't list it, so it doesn't appear anywhere.`, { docId: id, repair: note.state === "ok" ? "Add an entry to library.json from the note file." : null }));
  }
  return out;
}

function linkIssues(v) {
  const known = new Set([...v.notes.keys(), ...Object.keys(v.library?.docs ?? {})]), blocks = new Set(), out = [];
  const readable = [...v.notes].filter(([, n]) => n.state === "ok");
  for (const [, n] of readable) walk(n.doc.content, (b) => { if (b.attrs?.id) blocks.add(b.attrs.id); });
  for (const [id, n] of readable) {
    const lost = new Set(), cards = new Set();
    walk(n.doc.content, (b) => {
      if (b.type === "pageCard" && b.attrs?.docId && !known.has(b.attrs.docId)) cards.add(b.attrs.docId);
      for (const { type, attrs } of b.marks ?? []) {
        if (type !== "docLink" || !attrs?.docId) continue;
        if (!known.has(attrs.docId)) lost.add(attrs.docId);
        else if (attrs.blockId && v.notes.get(attrs.docId)?.state === "ok" && !blocks.has(attrs.blockId)) lost.add(attrs.blockId);
      }
    });
    if (cards.size) out.push(issue("pageCardBroken", "warning", id, `“${titleIn(v, id)}” has a page card for a missing page`, `${cards.size} nested page${cards.size === 1 ? "" : "s"} can't be found. The card is kept so it works again if the page comes back.`, { docId: id }));
    if (lost.size) out.push(issue("linkBroken", "info", id, `“${titleIn(v, id)}” links to ${lost.size} thing${lost.size === 1 ? "" : "s"} that can't be found`, "Links are kept so they work again if the target returns.", { docId: id }));
  }
  return out;
}

async function assetIssues(v) {
  const users = new Map(), out = [], here = new Set(v.assets);
  for (const [id, n] of v.notes) if (n.state === "ok") for (const a of assetNames([n.doc])) users.set(a, [...(users.get(a) ?? []), id]);
  const moved = new Set((await Promise.all((await movedAssetDirs(v.dir)).map(listDir))).flat());
  for (const [a, docs] of users) if (!here.has(a)) out.push(issue("assetMissing", "warning", a, "An image or file is missing", `${a} is used by “${titleIn(v, docs[0])}” but isn't in assets/.`, { docId: docs[0], repair: moved.has(a) ? `Bring ${a} back from backups/.` : null }));
  // A note that can't be read might use any file, so nothing counts as unused then.
  if (v.libraryError || [...v.notes.values()].some((n) => n.state !== "ok")) return out;
  for (const a of v.assets.filter((x) => !users.has(x))) {
    const { size } = await fs.stat(path.join(v.dir, "assets", a));
    out.push({ ...issue("assetUnused", "info", a, "Unused file", `${a} (${sizeText(size)}) isn't used by any note, template or deleted note.`, { repair: `Move assets/${a} to the repair backup.` }), size });
  }
  return out;
}

async function indexIssues({ dir }) {
  const data = await readFileOrNull(path.join(dir, "index", "index.json"));
  if (!data) return [];
  const repair = "Rebuild the search and link index from the notes.";
  try {
    const { version } = JSON.parse(data.toString("utf8"));
    return version === INDEX_VERSION ? [] : [issue("indexInvalid", "info", "index/index.json", "The search index is out of date", `It was built by format ${version}; this Draft uses ${INDEX_VERSION}.`, { repair })];
  } catch { return [issue("indexInvalid", "warning", "index/index.json", "The search index is damaged", "It is rebuilt from your notes; nothing in them is lost.", { repair })]; }
}

const journalIssues = async ({ dir }) => (await journals(dir)).filter(({ journal }) => journal.state === "writing")
  .map(({ folder, journal: j }) => issue("journalOpen", "critical", folder, `A ${j.kind} was interrupted`, `“${j.summary}” started ${when(j.startedAt)} and didn't finish. The files from before it are in backups/${folder}.`, { repair: "Put back the files from before it." }));

/** Every problem in the vault, most severe first. While notes sync, a missing file is no reason to drop its entry: that would delete the note on the other computers. */
export async function checkVault(dir, { synced = false } = {}) {
  const v = await readVault(dir);
  const leftovers = v.leftovers.map((n) => issue("tempFile", "info", `docs/${n}`, "Leftover file from an interrupted save", `docs/${n} is not a note.`, { repair: `Move docs/${n} to the repair backup.` }));
  const notes = (await Promise.all([...v.notes].map(([id, n]) => noteIssue(v, id, n)))).flat();
  const issues = [...libraryIssues(v), ...leftovers, ...notes, ...(await entryIssues(v, synced)), ...linkIssues(v), ...(await assetIssues(v)), ...(await indexIssues(v)), ...(await journalIssues(v))];
  return { notes: v.notes.size, assets: v.assets.length, issues: issues.sort((a, b) => RANK[b.severity] - RANK[a.severity] || a.title.localeCompare(b.title)) };
}
