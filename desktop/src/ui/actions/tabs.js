// Tabs and navigation (AppModel.swift): a view opens in its own tab once, and Back walks a tab's history.
import { ALL_VIEW, docView, makeTab } from "../../core/model.js";
import { restoreDoc } from "../../core/library.js";
import { nowMs } from "../../core/ids.js";
import { getState, setState } from "../store.js";
import { flushDocs, setLibrary } from "./save.js";
import { toast } from "./feedback.js";

const trails = new Map(); // tab id → { back: [view], forward: [view] }; kept for this session only
const trailOf = (id) => trails.get(id) ?? { back: [], forward: [] };
const sameView = (a, b) => ["kind", "docId", "folderId", "tag", "section"].every((k) => (a[k] ?? null) === (b[k] ?? null));

export const activeTab = (lib) => lib.tabs.find((t) => t.id === lib.activeTabId) ?? lib.tabs[0];
export const activeView = (lib) => activeTab(lib).view;
export const canGoBack = () => trailOf(getState().library.activeTabId).back.length > 0 || getState().library.activeTabId !== getState().library.tabs[0].id;
export const canGoForward = () => trailOf(getState().library.activeTabId).forward.length > 0;

const CLOSED = { panel: null, menu: null, overlay: null, railOpen: false, search: "", suggest: null, linkEditor: false };
function touchDoc(lib, view) {
  const m = view.docId ? lib.docs[view.docId] : null;
  return m ? { ...lib, docs: { ...lib.docs, [m.id]: { ...m, viewedAt: nowMs() } } } : lib;
}
function go(change) {
  flushDocs();
  setLibrary((lib) => { const next = change(lib); return touchDoc(next, activeView(next)); });
  setState(CLOSED);
}

export function openView(view, { newTab = false, background = false } = {}) {
  const lib = getState().library;
  const open = lib.tabs.find((t) => sameView(t.view, view));
  if (open) { if (!background) activateTab(open.id); return; }
  const current = activeTab(lib);
  const inPlace = !newTab && !background && view.kind !== "doc" && current.view.kind !== "doc" && current.id !== lib.tabs[0].id;
  if (inPlace) {
    trails.set(current.id, { back: [...trailOf(current.id).back, current.view], forward: [] });
    go((l) => ({ ...l, tabs: l.tabs.map((t) => (t.id === current.id ? { id: t.id, view } : t)) }));
    return;
  }
  const tab = makeTab(view);
  const at = lib.tabs.indexOf(current) + 1;
  const insert = (l) => ({ ...l, tabs: [...l.tabs.slice(0, at), tab, ...l.tabs.slice(at)], activeTabId: background ? l.activeTabId : tab.id });
  if (background) setLibrary(insert); else go(insert);
}

export function openDoc(id, blockId = null, options = {}) {
  const meta = getState().library.docs[id];
  if (!meta) { toast("That document no longer exists."); return; }
  if (meta.deletedAt != null) {
    toast(`“${meta.title || "Untitled"}” is in Recently Deleted.`, { label: "Restore", run: () => { setLibrary((l) => restoreDoc(l, id)); openDoc(id, blockId); } });
    return;
  }
  openView(docView(id), options);
  if (blockId && !options.background) setState({ focusBlock: { docId: id, blockId, at: nowMs() } });
}
/** Shows another document in the tab of the one on screen; Back returns to it. */
export function openDocHere(id) {
  const lib = getState().library, tab = activeTab(lib), view = docView(id);
  if (tab.view.kind !== "doc" || lib.tabs.some((t) => sameView(t.view, view))) { openDoc(id); return; }
  trails.set(tab.id, { back: [...trailOf(tab.id).back, tab.view], forward: [] });
  go((l) => ({ ...l, tabs: l.tabs.map((t) => (t.id === tab.id ? { id: t.id, view } : t)) }));
}
/** Ctrl+click and middle click open behind the current tab. */
export const openDocFrom = (event, id, blockId = null) => openDoc(id, blockId, { background: !!event && (event.ctrlKey || event.metaKey || event.button === 1) });

export function activateTab(id) {
  if (getState().library.activeTabId === id) { setState(CLOSED); return; }
  go((l) => ({ ...l, activeTabId: id }));
}
export function closeTab(id = getState().library.activeTabId) {
  const { tabs, activeTabId } = getState().library;
  const i = tabs.findIndex((t) => t.id === id);
  if (i <= 0) return false; // the home tab stays
  const rest = tabs.filter((t) => t.id !== id);
  trails.delete(id);
  go((l) => ({ ...l, tabs: rest, activeTabId: activeTabId === id ? (rest[i] ?? rest[i - 1]).id : activeTabId }));
  return true;
}
export const closeOtherTabs = (id) => go((l) => ({ ...l, tabs: l.tabs.filter((t, i) => i === 0 || t.id === id), activeTabId: id }));
export function cycleTab(step) {
  const { tabs, activeTabId } = getState().library;
  const i = tabs.findIndex((t) => t.id === activeTabId);
  activateTab(tabs[(i + step + tabs.length) % tabs.length].id);
}
export function moveTab(id, before) {
  setLibrary((l) => {
    const tab = l.tabs.find((t) => t.id === id);
    const rest = l.tabs.filter((t) => t.id !== id);
    const at = Math.max(1, before ? rest.findIndex((t) => t.id === before) : rest.length);
    return tab ? { ...l, tabs: [...rest.slice(0, at), tab, ...rest.slice(at)] } : l;
  });
}

function step(from, to) {
  const lib = getState().library, tab = activeTab(lib), trail = trailOf(tab.id);
  const view = trail[from].at(-1);
  if (!view) return false;
  trails.set(tab.id, { [from]: trail[from].slice(0, -1), [to]: [...trail[to], tab.view] });
  go((l) => ({ ...l, tabs: l.tabs.map((t) => (t.id === tab.id ? { id: t.id, view } : t)) }));
  return true;
}
export function goBack() {
  const { library } = getState();
  if (step("back", "forward")) return;
  const view = activeView(library);
  const parent = view.kind === "doc" ? library.docs[view.docId]?.parentDocId : null;
  if (parent && library.docs[parent]?.deletedAt == null) openDoc(parent); else activateTab(library.tabs[0].id);
}
export const goForward = () => step("forward", "back");
export const goHome = () => activateTab(getState().library.tabs[0].id);
/** The home tab shows any library view, like the Mac's rail rows do when it is active. */
export function openFromRail(view) {
  const lib = getState().library;
  if (lib.activeTabId === lib.tabs[0].id && view.kind !== "all") { openView(view, { newTab: true }); return; }
  if (sameView(view, ALL_VIEW)) goHome(); else openView(view);
}
