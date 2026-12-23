// Documents, folders, trash, Spaces and versions.
import { applyDerived, ensureBlockIds, reId, walk } from "../../core/blocks.js";
import * as days from "../../core/days.js";
import { newId, nowMs } from "../../core/ids.js";
import { assetNames } from "../../core/importing.js";
import * as L from "../../core/library.js";
import { ALL_VIEW, applySpaceSettings, emptyDoc, makeTab, spaceScoped } from "../../core/model.js";
import { builtInTemplate, templateBlocks } from "../../core/templates.js";
import { getState, setState } from "../store.js";
import { activeEditor, changeDoc, ensureDoc, flushAll, flushDocs, forgetDocs, markDirty, rebuildIndex, setLibrary } from "./save.js";
import { attempt, confirm, prompt, toast } from "./feedback.js";
import { activeView, closeTab, openDoc, openDocHere, openView } from "./tabs.js";

const api = window.draft;
const GENERAL = "General";
const lib = () => getState().library;
const writable = () => { const why = getState().readOnly; if (why) toast(why); return !why; };
export const todayKey = () => days.today(new Date(), lib().settings.dayStartHour);

/* ---------- Creating ---------- */

export function addDoc(doc, metaPatch) {
  const base = { id: doc.id, createdAt: doc.createdAt, updatedAt: doc.updatedAt, viewedAt: doc.updatedAt, starred: false, spaceId: lib().space.id };
  const meta = applyDerived({ ...base, ...metaPatch }, doc, lib().userStyles);
  setState((s) => ({ docs: { ...s.docs, [doc.id]: doc } }));
  setLibrary((l) => ({ ...l, docs: { ...l.docs, [doc.id]: Object.fromEntries(Object.entries(meta).filter(([, v]) => v != null)) } }));
  markDirty(doc.id);
  return doc.id;
}

export function createDoc({ title = "", folderId, open = true, content = null, meta = {} } = {}) {
  if (!writable()) return null;
  const view = activeView(lib());
  const here = view.kind === "folder" ? view.folderId : view.kind === "doc" ? lib().docs[view.docId]?.folderId : null;
  const doc = emptyDoc({ title, content: content && ensureBlockIds({ type: "doc", content }).content, styleId: lib().settings.defaultStyleId });
  const id = addDoc(doc, { folderId: folderId === undefined ? here : folderId, ...meta });
  if (open) openDoc(id);
  return id;
}

export function createChildPage(parentId, { id = newId("d_"), title, blocks }) {
  if (!writable()) return null;
  const parent = lib().docs[parentId];
  const appearance = getState().docs[parentId]?.appearance;
  const doc = { ...emptyDoc({ id, title, content: blocks?.length ? ensureBlockIds({ type: "doc", content: blocks }).content : null }), ...(appearance ? { appearance: { styleId: appearance.styleId, overrides: appearance.overrides } } : {}) };
  addDoc(doc, { parentDocId: parentId, folderId: parent?.folderId });
  walk(doc.content, (n) => { if (n.type === "pageCard" && lib().docs[n.attrs?.docId]) setLibrary((l) => L.patchDoc(l, n.attrs.docId, { parentDocId: doc.id })); });
  return doc;
}

export async function duplicateDoc(id) {
  if (!writable()) return;
  await flushDocs();
  const doc = await attempt("Could not duplicate", () => ensureDoc(id));
  if (!doc) return;
  const at = nowMs();
  const { folderId, parentDocId } = lib().docs[id];
  const copy = addDoc({ ...doc, id: newId("d_"), title: `${doc.title || "Untitled"} copy`, content: reId(doc.content), createdAt: at, updatedAt: at }, { folderId, parentDocId });
  toast("Document duplicated", { label: "Open", run: () => openDoc(copy) });
}

export async function renameDoc(id, title) {
  if (!writable() || !(await attempt("Could not rename", () => ensureDoc(id)))) return;
  changeDoc(id, { title: title.replace(/\s*\n\s*/g, " ") });
}

/* ---------- Templates ---------- */

export async function saveAsTemplate(id) {
  if (!writable()) return;
  await flushDocs();
  const doc = await attempt("Could not save the template", () => ensureDoc(id));
  const category = doc && (await prompt({ title: "Save as Template", text: "Choose a category for it.", value: GENERAL, action: "Save" }));
  if (category == null || !doc) return;
  const at = nowMs();
  addDoc({ ...doc, id: newId("d_"), content: reId(doc.content), createdAt: at, updatedAt: at }, { spaceId: null, template: category.trim() || GENERAL });
  toast(`Saved “${doc.title || "Untitled"}” as a template`);
}
export async function createFromTemplate(id) {
  if (!writable()) return;
  const builtIn = builtInTemplate(id);
  if (builtIn) { createDoc({ title: builtIn.title, content: templateBlocks(builtIn) }); return; }
  const template = await attempt("Could not open the template", () => ensureDoc(id));
  if (!template) return;
  const made = createDoc({ title: template.title, open: false });
  changeDoc(made, { content: reId(template.content), appearance: template.appearance });
  openDoc(made);
}
export const deleteTemplate = (id) => (writable() ? purge([id]) : null);

/* ---------- Trash, stars, moving ---------- */

export function trashDoc(id) {
  if (!writable()) return;
  flushDocs();
  const title = L.titleOf(lib().docs[id]);
  setLibrary((l) => L.trashDoc(l, id));
  setState({ panel: null });
  toast(`“${title}” moved to Recently Deleted`, { label: "Undo", run: () => setLibrary((l) => L.restoreDoc(l, id)) });
}
export const restoreDoc = (id) => { if (writable()) { setLibrary((l) => L.restoreDoc(l, id)); toast("Document restored"); } };

async function purge(ids) {
  forgetDocs(ids);
  setLibrary((l) => L.removeDocs(l, ids));
  for (const id of ids) await attempt("Could not delete a file", () => api.purgeDoc(id));
}
/** Removes a note nobody wrote in, with its tab and without asking. */
export async function discardDoc(id) {
  const tab = lib().tabs.find((t) => t.view.docId === id);
  if (tab) closeTab(tab.id);
  await purge([id]);
}
export async function deleteForever(id) {
  if (!writable()) return;
  const ids = [id, ...L.descendants(lib(), id).filter((d) => lib().docs[d].deletedAt != null)];
  const ok = await confirm({ title: `Delete “${L.titleOf(lib().docs[id])}” permanently?`, text: "The document and its saved versions are removed from this computer. This cannot be undone.", action: "Delete", danger: true });
  if (ok) await purge(ids);
}
export async function emptyTrash() {
  const ids = L.trashedDocs(lib()).map((m) => m.id);
  if (!ids.length || !writable()) return;
  const ok = await confirm({ title: `Delete ${ids.length} document${ids.length === 1 ? "" : "s"} permanently?`, text: "They and their saved versions are removed from this computer. This cannot be undone.", action: "Delete All", danger: true });
  if (ok) await purge(ids);
}
export const purgeExpired = () => { const ids = L.expiredTrash(lib()); return ids.length && !getState().readOnly ? purge(ids) : null; };

export const toggleStar = (id) => { if (writable()) setLibrary((l) => L.patchDoc(l, id, { starred: !l.docs[id].starred })); };
export function moveDoc(id, folderId) {
  if (!writable()) return;
  setLibrary((l) => L.moveDoc(l, id, folderId));
  toast(`Moved to ${lib().folders.find((f) => f.id === folderId)?.name ?? "Unsorted"}`);
}

/* ---------- Folders ---------- */

export async function createFolder(parentId = null, moveId = null) {
  if (!writable()) return;
  const name = (await prompt({ title: parentId ? "New Subfolder" : "New Folder", placeholder: "Folder name", action: "Create" }))?.trim();
  if (!name) return;
  const siblings = L.childFolders(lib(), parentId);
  const folder = { id: newId("f_"), name, color: "#5b6cf0", order: Math.max(-1, ...siblings.map((f) => f.order)) + 1, createdAt: nowMs(), spaceId: lib().space.id, ...(parentId ? { parentId } : {}) };
  setLibrary((l) => ({ ...l, folders: [...l.folders, folder], expandedFolders: [...l.expandedFolders, folder.id, ...(parentId ? [parentId] : [])].filter((x, i, a) => a.indexOf(x) === i) }));
  if (moveId) moveDoc(moveId, folder.id);
}
const patchFolder = (id, patch) => setLibrary((l) => ({ ...l, folders: l.folders.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));
export async function renameFolder(id) {
  const name = (await prompt({ title: "Rename Folder", value: lib().folders.find((f) => f.id === id)?.name, action: "Rename" }))?.trim();
  if (name && writable()) patchFolder(id, { name });
}
export const colorFolder = (id, color) => { if (writable()) patchFolder(id, { color }); };
export async function deleteFolder(id) {
  const folder = lib().folders.find((f) => f.id === id);
  const ok = folder && writable() && (await confirm({ title: `Delete the folder “${folder.name}”?`, text: "Its documents move to Unsorted. Nothing is deleted.", action: "Delete Folder", danger: true }));
  if (ok) setLibrary((l) => L.removeFolder(l, id));
}
export const toggleFolder = (id) => setLibrary((l) => ({ ...l, expandedFolders: l.expandedFolders.includes(id) ? l.expandedFolders.filter((x) => x !== id) : [...l.expandedFolders, id] }));

/* ---------- Daily notes and tasks ---------- */

export async function dailyNote(day, { create = true } = {}) {
  const found = L.liveDocs(lib()).find((m) => m.dailyDate === day);
  if (found || !create) return found?.id ?? null;
  const templateId = lib().settings.dailyTemplateId;
  const template = templateId && lib().docs[templateId]?.deletedAt == null ? await ensureDoc(templateId) : null;
  const id = createDoc({ title: days.dayTitle(day), folderId: null, open: false, meta: { dailyDate: day } });
  if (id && template) changeDoc(id, { content: reId(template.content), appearance: template.appearance });
  return id;
}
export async function openDaily(day = todayKey(), { inPlace = false } = {}) { const id = await dailyNote(day); if (id) (inPlace ? openDocHere : openDoc)(id); }

/** Change a document's content whether or not it is open in the editor. */
export async function changeContent(id, change) {
  await flushDocs();
  const doc = await attempt("Could not open the document", () => ensureDoc(id));
  const content = doc && change(doc.content);
  if (!content) { toast(`That is no longer in “${L.titleOf(lib().docs[id])}”.`); return false; }
  changeDoc(id, { content });
  await flushDocs();
  return true;
}

export async function addTask(day, text) {
  const id = await dailyNote(day);
  if (!id || !text.trim()) return;
  const item = { type: "taskItem", attrs: { id: newId("b_"), checked: false }, content: [{ type: "paragraph", attrs: { id: newId("b_") }, content: [{ type: "text", text: text.trim() }] }] };
  await changeContent(id, (root) => {
    const blocks = root.content ?? [], last = blocks.at(-1);
    if (last?.type === "taskList") return { ...root, content: [...blocks.slice(0, -1), { ...last, content: [...last.content, item] }] };
    const kept = blocks.length === 1 && last.type === "paragraph" && !last.content?.length ? [] : blocks;
    return { ...root, content: [...kept, { type: "taskList", attrs: { id: newId("b_") }, content: [item] }] };
  });
}

/* ---------- Spaces ---------- */

const saveSpace = (l) => ({ ...l, spaces: l.spaces.map((s) => (s.id === l.space.id ? { ...s, name: l.space.name, tabs: l.tabs, activeTabId: l.activeTabId, settings: spaceScoped(l.settings) } : s)) });
export async function switchSpace(id) {
  const target = lib().spaces.find((s) => s.id === id);
  if (!target || id === lib().space.id) return;
  await flushAll();
  setLibrary((l) => {
    const saved = saveSpace(l);
    const tabs = (target.tabs ?? []).filter((t) => t.view.kind !== "doc" || (l.docs[t.view.docId] && (l.docs[t.view.docId].spaceId ?? l.spaces[0].id) === id));
    return L.repairTabs({ ...saved, space: { id: target.id, name: target.name }, settings: applySpaceSettings(l.settings, target.settings), tabs: tabs.length ? tabs : [makeTab(ALL_VIEW)], activeTabId: target.activeTabId });
  });
  setState({ panel: null, search: "" });
  toast(`Switched to ${target.name}`);
  await rebuildIndex();
}
export async function createSpace() {
  const name = writable() && (await prompt({ title: "New Space", text: "A separate set of documents, folders, tags and settings.", placeholder: "Space name", action: "Create" }))?.trim();
  if (!name) return;
  const space = { id: newId("s_"), name };
  setLibrary((l) => ({ ...l, spaces: [...l.spaces, space] }));
  await switchSpace(space.id);
}
export async function renameSpace() {
  const name = writable() && (await prompt({ title: "Rename Space", value: lib().space.name, action: "Rename" }))?.trim();
  if (name) setLibrary((l) => ({ ...l, space: { ...l.space, name }, spaces: l.spaces.map((s) => (s.id === l.space.id ? { ...s, name } : s)) }));
}
export async function deleteSpace(id) {
  const owned = Object.values(lib().docs).filter((m) => (m.spaceId ?? lib().spaces[0].id) === id).length;
  if (id === lib().space.id || owned) { toast(owned ? "Only an empty Space can be deleted." : "Switch to another Space first."); return; }
  if (writable()) setLibrary((l) => ({ ...l, spaces: l.spaces.filter((s) => s.id !== id), folders: l.folders.filter((f) => f.spaceId !== id) }));
}

/* ---------- Versions ---------- */

export async function saveVersion(id) {
  if (!writable()) return;
  await flushDocs();
  const saved = await attempt("Could not save a version", async () => { await api.snapshotNow(await ensureDoc(id), "manual"); return true; });
  if (saved) toast("Version saved");
}
/** Puts a whole version into the note; in an open one as a single step that Ctrl+Z takes back. */
function putVersion(id, { title, content, appearance }) {
  const open = activeEditor();
  if (open?.id !== id) { changeDoc(id, { title, content, appearance }); return; }
  open.editor.replaceAll(content, appearance);
  changeDoc(id, { title, appearance });
}
export async function restoreVersion(id, name) {
  if (!writable()) return;
  await flushDocs();
  const before = await attempt("Could not restore the version", async () => {
    const [current, old] = [await ensureDoc(id), await api.loadSnapshot(id, name)];
    await api.snapshotNow(current, "before-restore");
    await api.recoverAssets(assetNames([old]));
    putVersion(id, { ...old, content: ensureBlockIds(old.content) });
    await flushDocs();
    return current;
  });
  if (!before) return;
  setState({ overlay: null });
  const at = Number(/^\d+/.exec(name)?.[0]);
  toast(`Restored the version from ${new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}. The version before it was saved.`, { label: "Undo", run: () => putVersion(id, before) });
}

/* ---------- Appearance ---------- */

export function setAppearance(id, change) {
  const doc = getState().docs[id];
  if (!doc || !writable()) return;
  const next = change(doc.appearance), open = activeEditor();
  if (open?.id === id) open.editor.setLook(next, changedParts(doc.appearance, next)); // undone there with Ctrl+Z
  else changeDoc(id, { appearance: next });
}
export const setCover = (id, cover) => setAppearance(id, ({ cover: _old, ...a }) => (cover ? { ...a, cover } : a));
export const cropCover = (id) => { if (writable()) setState({ overlay: { kind: "coverCrop", docId: id } }); };
/** Which parts of the look differ; a drag repeats the same ones. */
function changedParts(a, b) {
  const parts = ({ overrides, ...rest }) => ({ ...rest, ...overrides });
  const [x, y] = [parts(a), parts(b)];
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => x[k] !== y[k]).sort().join(",");
}
export const setOverride = (id, patch) => setAppearance(id, (a) => {
  const overrides = Object.fromEntries(Object.entries({ ...a.overrides, ...patch }).filter(([, v]) => v != null));
  return { ...a, overrides };
});
