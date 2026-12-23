// Saving: documents half a second after typing, the library a moment later, everything before closing.
import { applyDerived, ensureBlockIds } from "../../core/blocks.js";
import { patchDoc } from "../../core/library.js";
import { nowMs } from "../../core/ids.js";
import { indexEntry } from "../../core/vaultindex.js";
import { getState, setState } from "../store.js";
import { attempt, toast } from "./feedback.js";

const DOC_DELAY = 500, DOC_MAX_WAIT = 2000, LIBRARY_DELAY = 400, INDEX_DELAY = 2500, RETRY_DELAY = 5000;
const api = window.draft;

function debounced(run, delay, maxWait = Infinity) {
  let timer = null, first = 0;
  const fire = () => { clearTimeout(timer); timer = null; first = 0; return run(); };
  const schedule = (wait = delay) => {
    const now = Date.now();
    first ||= now;
    clearTimeout(timer);
    timer = setTimeout(fire, Math.max(0, Math.min(wait, first + maxWait - now)));
  };
  return Object.assign(schedule, { flush: () => (timer === null ? null : fire()) });
}

/* ---------- Library and index ---------- */

/** One run at a time; a caller that waits for the last run knows everything before it is written. */
function oneAtATime(run) {
  let last = Promise.resolve(true);
  return () => (last = last.catch(() => false).then(run));
}

let libraryDirty = false;
const writeLibrary = oneAtATime(async () => {
  if (!libraryDirty || getState().readOnly) return true;
  libraryDirty = false;
  try {
    const copy = await api.saveLibrary(getState().library);
    if (copy) toast("Another program changed the library file. Its version is kept in the vault's backups folder.");
    return true;
  } catch (e) {
    console.error("Could not save the library:", e);
    libraryDirty = true;
    toast("Draft could not save the library. It will try again.");
    scheduleLibrary(RETRY_DELAY);
    return false;
  }
});
const scheduleLibrary = debounced(writeLibrary, LIBRARY_DELAY, DOC_MAX_WAIT);
const scheduleIndex = debounced(() => attempt("Could not save the index", () => api.saveIndex(getState().index)), INDEX_DELAY);

export function setLibrary(change) {
  setState((s) => ({ library: change(s.library) }));
  if (getState().readOnly) return;
  libraryDirty = true;
  scheduleLibrary();
}
export const setSettings = (patch) => setLibrary((lib) => ({ ...lib, settings: { ...lib.settings, ...patch } }));

/* ---------- Documents ---------- */

const dirty = new Set();
/** The editor on screen registers here so its text is pulled in before each save. */
let active = null;
export const setActiveEditor = (entry) => { active = entry; };
export const activeEditor = () => active;

const setSave = (id, value) => { if (getState().save[id] !== value) setState((s) => ({ save: { ...s.save, [id]: value } })); };

export async function ensureDoc(id) {
  const cached = getState().docs[id];
  if (cached) return cached;
  const { doc, readOnly } = await api.loadDoc(id);
  if (!doc) return null;
  const ready = { ...doc, content: ensureBlockIds(doc.content) };
  setState((s) => ({ docs: { ...s.docs, [id]: s.docs[id] ?? ready }, readOnly: readOnly ?? s.readOnly }));
  return getState().docs[id];
}

/** Change a loaded document. It is written after a short pause. */
export function changeDoc(id, patch) {
  const doc = getState().docs[id];
  if (!doc || getState().readOnly) return;
  const next = { ...doc, ...patch, updatedAt: nowMs() };
  setState((s) => ({ docs: { ...s.docs, [id]: next } }));
  if (patch.title !== undefined) setLibrary((lib) => patchDoc(lib, id, { title: patch.title }));
  markDirty(id);
}
export function markDirty(id) {
  dirty.add(id);
  setSave(id, "saving");
  scheduleDocs();
}
export function editorChanged() {
  if (!active || getState().readOnly) return;
  active.dirty = true;
  markDirty(active.id);
}

function pullEditor() {
  if (!active?.dirty) return;
  active.dirty = false;
  const { id, editor } = active;
  const doc = getState().docs[id];
  if (!doc) return;
  active.content = ensureBlockIds(editor.content()); // lets the page tell its own edits from outside changes
  setState((s) => ({ docs: { ...s.docs, [id]: { ...doc, content: active.content, updatedAt: nowMs() } } }));
}

function refreshMeta(id) {
  const { docs, library, index } = getState();
  const doc = docs[id], meta = library.docs[id];
  if (!doc || !meta) return;
  const next = { ...applyDerived(meta, doc, library.userStyles), updatedAt: doc.updatedAt };
  setLibrary((lib) => ({ ...lib, docs: { ...lib.docs, [id]: next } }));
  const entry = indexEntry(doc, { daily: meta.dailyDate ?? null, rules: library.settings.tagRules });
  setState({ index: { ...index, entries: { ...index.entries, [id]: entry } } });
  scheduleIndex();
}

const writeDirty = oneAtATime(async () => {
  const ids = [...dirty];
  dirty.clear();
  let ok = true;
  for (const id of ids) {
    const doc = getState().docs[id];
    if (!doc) continue;
    refreshMeta(id);
    try {
      const copy = await api.saveDoc(doc);
      if (copy) toast(`Another program changed “${doc.title || "Untitled"}”. Its version is kept in the vault's backups folder.`);
      setState({ lastSaveAt: nowMs() });
      if (!dirty.has(id)) setSave(id, "saved");
    } catch (e) {
      console.error(`Could not save ${id}:`, e);
      ok = false;
      dirty.add(id);
      setSave(id, "error");
      toast("Draft could not save this document. It will try again.");
      scheduleDocs(RETRY_DELAY);
    }
  }
  return ok;
});
// The editor's text is taken at once: by the time an earlier save ends, another page may be on screen.
const writeDocs = () => { pullEditor(); return writeDirty(); };
const scheduleDocs = debounced(writeDocs, DOC_DELAY, DOC_MAX_WAIT);

export const flushDocs = () => scheduleDocs.flush() ?? writeDocs();

/** Everything to disk; false when something could not be written. */
export async function flushAll() {
  const docs = await flushDocs();
  const lib = await writeLibrary();
  scheduleIndex.flush();
  return docs !== false && lib !== false;
}
/** Drop a deleted document from memory so a late save cannot bring its file back. */
export function forgetDocs(ids) {
  ids.forEach((id) => dirty.delete(id));
  setState((s) => ({
    docs: Object.fromEntries(Object.entries(s.docs).filter(([id]) => !ids.includes(id))),
    index: { ...s.index, entries: Object.fromEntries(Object.entries(s.index.entries).filter(([id]) => !ids.includes(id))) },
  }));
}
export async function rebuildIndex(full = false) {
  await flushAll();
  const { library, index } = getState();
  const next = await attempt("Could not rebuild the index", () => api.refreshIndex(library.docs, library.settings.tagRules, full ? null : index));
  if (next) setState({ index: next });
  return !!next;
}
