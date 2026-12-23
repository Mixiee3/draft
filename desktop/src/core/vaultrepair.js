// Repairs for what Vault Check finds, all or nothing (VaultRepair.swift). Every file a repair touches is first
// copied to backups/repair-<time>/files with a journal.json, in the Mac app's format, so either app can undo it.
import { promises as fs } from "node:fs";
import path from "node:path";
import { applyDerived, ensureBlockIds, walk } from "./blocks.js";
import { encodeJSON, sameJSON } from "./json.js";
import { migrateLibrary, NewerSchemaError } from "./migrations.js";
import { emptyLibrary, normalizeMeta } from "./model.js";
import { writeAtomic } from "./vault.js";
import { checkVault, journals, listDir, movedAssetDirs, newestVersion, readFileOrNull, readNote, readVault } from "./vaultcheck.js";

const FOLDER = /^[A-Za-z0-9._-]+$/;
export const stampOf = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z").replaceAll(":", "-");
const noteFile = (id) => `docs/${id}.json`;
const orEmpty = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null));

/* ---------- The library, from the notes ---------- */

async function newestLibraryBackup(dir) {
  const found = [];
  for (const name of await listDir(path.join(dir, "backups"))) {
    const file = path.join(dir, "backups", name, ...(/library.*\.json$/.test(name) && !name.includes("unreadable") ? [] : ["files", "library.json"]));
    const data = await readFileOrNull(file);
    if (data) found.push({ data, at: (await fs.stat(file)).mtimeMs });
  }
  for (const { data } of found.sort((a, b) => b.at - a.at)) {
    try { return migrateLibrary(data.toString("utf8")).library; } catch { /* damaged too: try the one before it */ }
  }
  return null;
}

function parentsOf(notes) {
  const parents = new Map();
  for (const [id, n] of notes) if (n.state === "ok") walk(n.doc.content, (b) => { if (b.type === "pageCard" && b.attrs?.docId) parents.set(b.attrs.docId, id); });
  return parents;
}
const entryFor = (id, doc, library, parentDocId) => applyDerived(normalizeMeta(orEmpty({ createdAt: doc.createdAt, updatedAt: doc.updatedAt, spaceId: library.space.id, parentDocId }), id), doc, library.userStyles);

/** Entries whose file can't be read stay; those without a file go, unless notes sync (then their file may still arrive). */
export async function rebuiltLibrary(v, synced) {
  const base = v.library ?? (await newestLibraryBackup(v.dir)) ?? emptyLibrary(), parents = parentsOf(v.notes);
  const readable = [...v.notes].filter(([, n]) => n.state === "ok");
  const docs = Object.fromEntries(readable.map(([id, { doc }]) => [id, base.docs[id] ? { ...applyDerived(base.docs[id], doc, base.userStyles), updatedAt: doc.updatedAt } : entryFor(id, doc, base, parents.get(id))]));
  const kept = Object.fromEntries(Object.entries(base.docs).filter(([id]) => synced || v.notes.has(id)));
  return { ...base, docs: { ...kept, ...docs } };
}

/* ---------- Planning: reads only ---------- */

const patchEntry = (library, id, drop) => { const { [drop]: _gone, ...entry } = library.docs[id]; return { ...library, docs: { ...library.docs, [id]: entry } }; };
const withoutEntry = (library, id) => { const { [id]: _gone, ...docs } = library.docs; return { ...library, docs }; };
const note = (id, doc) => ({ [noteFile(id)]: encodeJSON({ ...doc, id }) });

/** For each kind of problem: the file changes and the library it leaves, or null when nothing safe can be done. */
const REPAIRS = {
  libraryUnreadable: async (v, _i, _library, synced) => ({ library: await rebuiltLibrary(v, synced) }),
  docUnlisted: (v, { subject: id }, library) => { const n = v.notes.get(id); return n?.state === "ok" ? { library: { ...library, docs: { ...library.docs, [id]: entryFor(id, n.doc, library, parentsOf(v.notes).get(id)) } } } : null; },
  docMissing: async (v, { subject: id }, library) => { const old = await newestVersion(v.dir, id); return old ? { files: note(id, old.doc) } : { library: withoutEntry(library, id) }; },
  parentMissing: (_v, { subject: id }, library) => ({ library: patchEntry(library, id, "parentDocId") }),
  folderMissing: (_v, { subject: id }, library) => ({ library: patchEntry(library, id, "folderId") }),
  docMalformed: async (v, { subject: id }) => { const old = await newestVersion(v.dir, id); return old && { files: note(id, old.doc) }; },
  docIdMismatch: (v, { subject: id }) => ({ files: note(id, v.notes.get(id).doc) }),
  blockIdDuplicate: (v, { subject: id }) => { const n = v.notes.get(id); return { files: note(id, { ...n.doc, content: ensureBlockIds(n.raw) }) }; },
  tempFile: (_v, { subject }) => ({ files: { [subject]: null } }),
  assetUnused: (_v, { subject }) => ({ files: { [`assets/${subject}`]: null } }),
  assetMissing: async (v, { subject }) => {
    for (const dir of await movedAssetDirs(v.dir)) { const data = await readFileOrNull(path.join(dir, subject)); if (data) return { files: { [`assets/${subject}`]: data } }; }
    return null;
  },
  indexInvalid: () => ({ files: { "index/index.json": null } }),
  journalOpen: (_v, { subject }) => ({ rollback: subject }),
};
const SAME = { docUnreadable: "docMalformed", docIdDuplicate: "docIdMismatch" };

/** What repairing these problems would change. `files` maps a path to its new contents, or null to move it to the backup; `skipped` are left as they are. */
export async function planRepair(dir, issues, { synced = false } = {}) {
  const v = await readVault(dir), rollbacks = [], fixes = [], steps = [], skipped = [];
  if (issues.some((i) => i.kind === "libraryNewer")) return { files: {}, rollbacks, fixes, steps, skipped: issues.map((i) => i.title) }; // a newer Draft owns this vault
  let library = v.library, files = {};
  for (const i of [...issues].sort((a, b) => (b.kind === "libraryUnreadable") - (a.kind === "libraryUnreadable"))) {
    const repair = i.repair && REPAIRS[SAME[i.kind] ?? i.kind], change = repair && (await repair(v, i, library, synced));
    if (!change) { skipped.push(i.title); continue; }
    library = change.library ?? library;
    files = { ...files, ...change.files };
    if (change.rollback) rollbacks.push(change.rollback);
    fixes.push(i.id);
    steps.push(`${i.title}: ${i.repair}`);
  }
  if (library && (!v.library || !sameJSON(library, v.library))) files = { ...files, "library.json": encodeJSON(library, { pretty: true }) };
  return { files, rollbacks, fixes, steps, skipped };
}

const STEPS_SHOWN = 60;
/** Settings › Recovery › Rebuild: library.json made again from the note files, with every difference as a step. */
export async function planLibraryRebuild(dir, { synced = false } = {}) {
  const v = await readVault(dir), none = { files: {}, steps: [], skipped: [], rollbacks: [], fixes: [] };
  if (v.libraryError instanceof NewerSchemaError) return none;
  const next = await rebuiltLibrary(v, synced), old = v.library?.docs ?? {};
  if (v.library && sameJSON(next, v.library)) return none;
  const name = (m, id) => `“${m.title || id}”`, ids = Object.keys({ ...next.docs, ...old }).sort();
  const lines = ids.flatMap((id) => {
    const a = old[id], b = next.docs[id];
    if (!a) return [`add ${name(b, id)}`];
    if (!b) return [`leave out ${name(a, id)} (no readable file)`];
    if (a.title !== b.title) return [`${name(a, id)} → ${name(b, id)} (title from the note)`];
    return ["words", "excerpt", "blocks"].some((k) => a[k] !== b[k]) ? [`${name(b, id)}: counts and preview refreshed`] : [];
  });
  const shown = lines.length ? lines.slice(0, STEPS_SHOWN) : ["derived fields refreshed; no entries change"];
  const more = lines.length > STEPS_SHOWN ? [`library.json: and ${lines.length - STEPS_SHOWN} more.`] : [];
  return { ...none, files: { "library.json": encodeJSON(next, { pretty: true }) }, steps: [...shown.map((l) => `library.json: ${l}.`), ...more] };
}

/* ---------- Applying and undoing ---------- */

const saveJournal = (folder, journal) => writeAtomic(path.join(folder, "journal.json"), encodeJSON(journal, { pretty: true }));
const inside = (dir, rel) => { const file = path.resolve(dir, rel); if (!file.startsWith(dir + path.sep)) throw new Error("A backup names a file outside the vault."); return file; };

async function putBack(dir, folder, journal) {
  for (const rel of journal.touched) await writeAtomic(inside(dir, rel), await fs.readFile(inside(path.join(folder, "files"), rel)));
  for (const rel of journal.created) await fs.rm(inside(dir, rel), { force: true });
}

/** Puts back the files from before a repair: Undo, or the end of one that was interrupted. What they replace is kept in `after`. */
export async function undoRepair(dir, name) {
  if (!FOLDER.test(name)) throw new Error("Invalid backup name");
  const found = (await journals(dir)).find((j) => j.folder === name);
  if (!found) throw new Error(`${name} has no journal, so Draft can't tell what to put back.`);
  if (["undone", "rolledBack"].includes(found.journal.state)) return;
  const folder = path.join(dir, "backups", name);
  for (const rel of [...found.journal.touched, ...found.journal.created]) { const data = await readFileOrNull(inside(dir, rel)); if (data) await writeAtomic(inside(path.join(folder, "after"), rel), data); }
  await putBack(dir, folder, found.journal);
  await saveJournal(folder, { ...found.journal, state: "undone" });
}

async function backupFolder(dir, kind, now) {
  const base = path.join(dir, "backups", `${kind}-${stampOf(now)}`), taken = (f) => fs.stat(f).then(() => true, () => false);
  let folder = base;
  for (let i = 2; await taken(folder); i++) folder = `${base}-${i}`;
  return folder;
}

async function write(dir, files) {
  for (const [rel, data] of Object.entries(files)) await (data === null ? fs.rm(inside(dir, rel), { force: true }) : writeAtomic(inside(dir, rel), data));
}
async function verify(dir, { files, fixes }) {
  for (const rel of Object.keys(files).filter((r) => files[r] !== null && r.startsWith("docs/"))) if (readNote(await fs.readFile(inside(dir, rel))).state !== "ok") throw new Error(`${rel} can't be read after the repair.`);
  const left = (await checkVault(dir)).issues.filter((i) => fixes.includes(i.id));
  if (left.length) throw new Error(`The check still finds ${left.length} of the problems (${left[0].title}).`);
}

/** Carries out a plan; returns the name of its backup folder. When anything goes wrong every file is put back. */
export async function applyRepair(dir, plan, { summary, kind = "repair", now = Date.now() }) {
  for (const name of plan.rollbacks) await undoRepair(dir, name);
  const names = Object.keys(plan.files).sort();
  if (!names.length) return plan.rollbacks[0] ?? null;
  const folder = await backupFolder(dir, kind, now), touched = [], created = [];
  for (const rel of names) {
    const data = await readFileOrNull(inside(dir, rel));
    if (data) { await writeAtomic(path.join(folder, "files", rel), data); touched.push(rel); } else if (plan.files[rel] !== null) created.push(rel);
  }
  const journal = { kind, summary, startedAt: now, state: "writing", touched, created, fixes: plan.fixes };
  await saveJournal(folder, journal);
  try {
    await write(dir, plan.files);
    await verify(dir, plan);
  } catch (e) {
    await putBack(dir, folder, journal);
    await saveJournal(folder, { ...journal, state: "rolledBack" });
    throw new Error(`Nothing was changed: ${e.message} Every file was put back.`, { cause: e });
  }
  await saveJournal(folder, { ...journal, state: "done" });
  return path.basename(folder);
}
