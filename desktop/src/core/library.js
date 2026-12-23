// Pure operations on the library index: Spaces, trash, folders, sorting (Trash.swift, AppModel.swift).
// Every function returns a new library.
import { ALL_VIEW, makeTab } from "./model.js";

export const TRASH_DAYS = 30;
const DAY_MS = 86_400_000;

const firstSpace = (lib) => lib.spaces[0]?.id ?? lib.space.id;
export const inSpace = (lib, x) => (x.spaceId ?? firstSpace(lib)) === lib.space.id;
export const allDocs = (lib) => Object.values(lib.docs);
export const liveDocs = (lib) => allDocs(lib).filter((m) => m.deletedAt == null && m.template == null && inSpace(lib, m));
export const trashedDocs = (lib) => allDocs(lib).filter((m) => m.deletedAt != null && inSpace(lib, m));
export const spaceFolders = (lib) => lib.folders.filter((f) => inSpace(lib, f));
export const titleOf = (m) => m?.title || "Untitled";

export function patchDoc(lib, id, patch) {
  return lib.docs[id] ? { ...lib, docs: { ...lib.docs, [id]: { ...lib.docs[id], ...patch } } } : lib;
}

const without = (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));

/** An "all" tab always comes first, and the active tab always exists. */
export function repairTabs(lib) {
  const usable = lib.tabs.filter((t) => !t.view.docId || (lib.docs[t.view.docId] && lib.docs[t.view.docId].deletedAt == null));
  const tabs = usable[0]?.view.kind === "all" ? usable : [makeTab(ALL_VIEW), ...usable];
  return { ...lib, tabs, activeTabId: tabs.some((t) => t.id === lib.activeTabId) ? lib.activeTabId : tabs[0].id };
}

export function descendants(lib, id) {
  const out = [];
  const visit = (p) => { for (const m of allDocs(lib)) if (m.parentDocId === p && !out.includes(m.id)) { out.push(m.id); visit(m.id); } };
  visit(id);
  return out.filter((d) => d !== id);
}

function stampDocs(lib, ids, change) {
  return { ...lib, docs: { ...lib.docs, ...Object.fromEntries(ids.map((i) => [i, change(lib.docs[i])])) } };
}

export function trashDoc(lib, id, now = Date.now()) {
  if (!lib.docs[id] || lib.docs[id].deletedAt != null) return lib;
  const ids = [id, ...descendants(lib, id).filter((d) => lib.docs[d].deletedAt == null)];
  return repairTabs(stampDocs(lib, ids, (m) => ({ ...m, deletedAt: now })));
}

export function restoreDoc(lib, id) {
  const stamp = lib.docs[id]?.deletedAt;
  if (stamp == null) return lib;
  const ids = [id, ...descendants(lib, id).filter((d) => lib.docs[d].deletedAt === stamp)];
  const next = stampDocs(lib, ids, (m) => without(m, ["deletedAt"]));
  const parent = next.docs[id].parentDocId;
  const orphan = parent && (!next.docs[parent] || next.docs[parent].deletedAt != null);
  return orphan ? { ...next, docs: { ...next.docs, [id]: without(next.docs[id], ["parentDocId"]) } } : next;
}

export const expiredTrash = (lib, now = Date.now()) => allDocs(lib).filter((m) => m.deletedAt != null && m.deletedAt < now - TRASH_DAYS * DAY_MS).map((m) => m.id);

export const removeDocs = (lib, ids) => repairTabs({ ...lib, docs: without(lib.docs, ids) });

export function moveDoc(lib, id, folderId) {
  if (!lib.docs[id]) return lib;
  const { folderId: _f, parentDocId: _p, ...rest } = lib.docs[id];
  return { ...lib, docs: { ...lib.docs, [id]: folderId ? { ...rest, folderId } : rest } };
}

export function folderPath(lib, id) {
  const chain = [];
  for (let f = lib.folders.find((x) => x.id === id); f && !chain.includes(f); f = lib.folders.find((x) => x.id === f.parentId)) chain.unshift(f);
  return chain;
}

/** Folders inside `parentId` (null for the top level) in sidebar order. */
export function childFolders(lib, parentId = null) {
  return spaceFolders(lib).filter((f) => (f.parentId ?? null) === parentId)
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
}

/** Removing a folder keeps its notes: they move to Unsorted, and its subfolders move up. */
export function removeFolder(lib, id) {
  const gone = lib.folders.find((f) => f.id === id);
  if (!gone) return lib;
  const folders = lib.folders.filter((f) => f.id !== id).map((f) => (f.parentId === id ? { ...without(f, ["parentId"]), ...(gone.parentId ? { parentId: gone.parentId } : {}) } : f));
  const docs = Object.fromEntries(Object.entries(lib.docs).map(([k, m]) => [k, m.folderId === id ? without(m, ["folderId"]) : m]));
  const tabs = lib.tabs.map((t) => (t.view.folderId === id ? { ...t, view: ALL_VIEW } : t)).filter((t, i) => i === 0 || t.view.kind !== "all");
  return repairTabs({ ...lib, folders, docs, tabs, expandedFolders: lib.expandedFolders.filter((x) => x !== id) });
}

/** The notes a library view lists: top-level only, daily notes when shown. */
export function docsInView(lib, view) {
  if (view.kind === "trash") return trashedDocs(lib);
  const showDaily = lib.settings.showDailyNotes;
  const docs = liveDocs(lib).filter((m) => !m.parentDocId && (showDaily || !m.dailyDate));
  if (view.kind === "folder") return docs.filter((m) => m.folderId === view.folderId);
  if (view.kind === "unsorted") return docs.filter((m) => !m.folderId || !lib.folders.some((f) => f.id === m.folderId));
  if (view.kind === "starred") return liveDocs(lib).filter((m) => m.starred);
  if (view.kind === "shared") return [];
  return docs;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function sortDocs(docs, { key, dir }) {
  const sign = dir === "asc" ? 1 : -1;
  const by = key === "name" ? (a, b) => collator.compare(titleOf(a), titleOf(b)) : (a, b) => (a[key] ?? 0) - (b[key] ?? 0);
  return [...docs].sort((a, b) => sign * by(a, b) || b.updatedAt - a.updatedAt);
}

/** Today / Yesterday / This Week / month / year headings; one group when sorted by name. */
export function dateGroups(docs, key, now = new Date()) {
  if (key === "name") return [{ title: null, docs }];
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const label = (ms) => {
    const d = new Date(ms);
    if (ms >= startOfToday) return "Today";
    if (ms >= startOfToday - DAY_MS) return "Yesterday";
    if (ms >= startOfToday - 6 * DAY_MS) return "This Week";
    return d.getFullYear() === now.getFullYear() ? d.toLocaleString(undefined, { month: "long" }) : String(d.getFullYear());
  };
  return docs.reduce((groups, m) => {
    const title = label(m[key]);
    const last = groups.at(-1);
    return last?.title === title ? [...groups.slice(0, -1), { title, docs: [...last.docs, m] }] : [...groups, { title, docs: [m] }];
  }, []);
}
