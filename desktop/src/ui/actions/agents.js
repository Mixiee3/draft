// Agent proposals: shown one at a time, applied as a whole or not at all, and undone in one step.
import { ensureBlockIds } from "../../core/blocks.js";
import { allowed, changesLibrary, checkFolder, FILE_ACTIONS, isDestructive, parseStyle, permissionOf, refuse, validateProposal } from "../../core/agents/edits.js";
import { newId, nowMs } from "../../core/ids.js";
import { sameJSON } from "../../core/json.js";
import * as L from "../../core/library.js";
import { markdownToBlocks } from "../../core/mdparse.js";
import { changeNote } from "../../editor/agentedits.js";
import { getState, setState } from "../store.js";
import { attempt, toast } from "./feedback.js";
import { createChildPage, createDoc, switchSpace, todayKey } from "./library.js";
import { activeEditor, changeDoc, ensureDoc, flushAll, setLibrary } from "./save.js";
import { openDoc } from "./tabs.js";

const EVERY = 1_000, FOLDER_COLOR = "#5b6cf0";
const STAND_IN = `${"0".repeat(16)}.png`;
const api = window.draft, lib = () => getState().library, later = new Set();
const setAgents = (patch) => setState((s) => ({ agents: { ...s.agents, ...patch } }));
const spaceOf = (m) => m.spaceId ?? lib().spaces[0].id;
const message = (e) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
class Stale extends Error {}

/* ---------- Finding and showing ---------- */

let looking = false;
async function look() {
  const { readOnly, overlay, dialog, menu, agents } = getState();
  if (looking || readOnly) return;
  looking = true;
  try {
    const pending = await api.agentPending();
    if (pending.length !== agents.waiting) setAgents({ waiting: pending.length });
    const next = pending.find((p) => !later.has(p.id)), now = getState();
    if (next && !overlay && !dialog && !menu && !now.overlay && !now.dialog && !now.menu) setState({ overlay: { kind: "agent", proposal: next } });
  } catch (e) { console.warn("Agent proposals:", e.message); } finally { looking = false; }
}
export const watchAgents = () => { look(); setInterval(look, EVERY); };
export const reviewWaiting = () => { later.clear(); look(); };
export function decideLater(proposal) { later.add(proposal.id); setState({ overlay: null }); }
export async function reject(proposal) {
  setState({ overlay: null });
  later.add(proposal.id); // it must not come back when the answer could not be written
  await attempt("Could not record your answer", () => api.agentSettle(proposal.id, "rejected", "The user declined this change in Draft."));
}

/* ---------- What a proposal would do ---------- */

export const partsOf = (p) => p.parts ?? [{ documentId: p.documentId, documentTitle: p.documentTitle, expectedRevision: p.expectedRevision, edits: p.edits }];

async function note(id, title) {
  const m = lib().docs[id];
  if (!m || m.deletedAt != null || m.template != null) refuse(`“${title || "Untitled"}” is not available any more.`);
  return (await ensureDoc(id)) ?? refuse(`“${title || "Untitled"}” is missing.`);
}
const options = () => ({ today: todayKey(), userStyles: lib().userStyles });
const withoutFiles = (edits) => edits.map((e) => (FILE_ACTIONS.has(e.action) ? { ...e, value: STAND_IN } : e));

/** Each note before and after, for the review. Nothing is changed. */
export async function previewOf(proposal) {
  validateProposal(proposal);
  if (changesLibrary(proposal)) return [];
  return Promise.all(partsOf(proposal).map(async (part) => {
    const doc = await note(part.documentId, part.documentTitle), { content, appearance } = changeNote(doc, withoutFiles(part.edits), options());
    return { doc, after: { ...doc, ...(content ? { content } : {}), ...(appearance ? { appearance } : {}) } };
  }));
}

/* ---------- Applying to notes ---------- */

/** The editor on screen takes new content as one undo step of its own. */
function put(id, patch) {
  const entry = activeEditor();
  if (patch.content && entry?.id === id) entry.editor.replaceAll(patch.content);
  const rest = entry?.id === id ? Object.fromEntries(Object.entries(patch).filter(([k]) => k !== "content")) : patch;
  if (Object.keys(rest).length) changeDoc(id, rest);
}
async function copyFiles(proposal, edits) {
  const out = [];
  for (const [i, e] of edits.entries()) {
    if (!FILE_ACTIONS.has(e.action)) { out.push(e); continue; }
    const { assetId, name, size } = await api.agentTakeFile(proposal.id, i);
    out.push({ ...e, value: assetId, text: e.action === "insert_file" ? name : e.text, expectedText: String(size) });
  }
  return out;
}
/** Pages of a collection's items follow the change; returns how to take that back. */
function followPages(id, { pages = [], titles = [], trashed = [] }) {
  const old = titles.map((t) => ({ id: t.id, title: lib().docs[t.id]?.title ?? "" }));
  const rename = (list) => list.forEach((t) => { if (getState().docs[t.id]) changeDoc(t.id, { title: t.title }); });
  for (const p of pages) createChildPage(id, { ...p, blocks: null });
  rename(titles);
  trashed.filter((t) => lib().docs[t]).forEach((t) => setLibrary((l) => L.trashDoc(l, t)));
  return () => {
    rename(old);
    setLibrary((l) => trashed.filter((t) => l.docs[t]).reduce(L.restoreDoc, pages.reduce((x, p) => L.trashDoc(x, p.id), l)));
  };
}

async function applyToNotes(proposal) {
  const parts = partsOf(proposal), plans = [];
  for (const part of parts) {
    const doc = await note(part.documentId, part.documentTitle);
    const linked = part.edits.find((e) => e.action === "link_note" && lib().docs[e.value]?.deletedAt !== undefined && lib().docs[e.value]?.deletedAt !== null);
    if (linked || part.edits.some((e) => e.action === "link_note" && !lib().docs[e.value])) refuse("The note to link to no longer exists.");
    changeNote(doc, withoutFiles(part.edits), options()); // every edit must fit before a file is copied
    plans.push({ doc, change: changeNote(doc, await copyFiles(proposal, part.edits), options()) });
  }
  for (const { change } of plans) for (const t of change.titles ?? []) await ensureDoc(t.id);
  for (const { doc } of plans) await api.snapshotNow(doc, "before-restore");
  if (plans.some(({ doc }) => getState().docs[doc.id] !== doc || (activeEditor()?.id === doc.id && activeEditor().dirty))) throw new Stale("You changed the note while the proposal was being applied. Nothing was applied.");
  const undoPages = plans.map(({ doc, change: { content, appearance, ...pages } }) => {
    put(doc.id, { ...(content ? { content } : {}), ...(appearance ? { appearance } : {}) });
    return followPages(doc.id, pages);
  });
  await flushAll();
  const after = new Map(plans.map(({ doc }) => [doc.id, getState().docs[doc.id]]));
  if (parts.length === 1) openDoc(parts[0].documentId);
  return () => {
    const touched = plans.find(({ doc }) => { const now = getState().docs[doc.id], then = after.get(doc.id); return !now || lib().docs[doc.id]?.deletedAt != null || !sameJSON(now.content, then.content) || !sameJSON(now.appearance, then.appearance); });
    if (touched) refuse(`“${touched.doc.title || "Untitled"}” was changed since. The version before the agent's change is in its history.`);
    plans.forEach(({ doc, change }) => put(doc.id, change.content ? { content: doc.content } : { appearance: doc.appearance }));
    undoPages.forEach((undo) => undo());
  };
}

/* ---------- Applying to the library ---------- */

function folderIn(id, space) {
  if (id === undefined || id === "unsorted") return null;
  return lib().folders.some((f) => f.id === id && spaceOf(f) === space) ? id : refuse("The folder no longer exists in that Space.");
}
const patchFolder = (id, patch) => setLibrary((l) => ({ ...l, folders: l.folders.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));

const LIBRARY = {
  create_document: (_p, e) => {
    const space = e.target ?? lib().space.id;
    if (!lib().spaces.some((s) => s.id === space)) refuse("That Space no longer exists.");
    const id = createDoc({ title: (e.expectedText ?? "").trim().replace(/\s*\n\s*/g, " "), folderId: folderIn(e.value, space), open: space === lib().space.id, content: e.text ? ensureBlockIds({ type: "doc", content: markdownToBlocks(e.text) }).content : null, meta: { spaceId: space } });
    return { said: `Created note ${id}.`, undo: () => setLibrary((l) => L.trashDoc(l, id)) };
  },
  rename_document: async (p, e) => {
    const old = (await note(p.documentId, p.documentTitle)).title, title = e.expectedText.trim();
    changeDoc(p.documentId, { title });
    return { said: `Renamed to “${title}”.`, undo: () => changeDoc(p.documentId, { title: old }) };
  },
  move_document: async (p, e) => {
    await note(p.documentId, p.documentTitle);
    const meta = lib().docs[p.documentId], space = e.target ?? spaceOf(meta), ids = [meta.id, ...L.descendants(lib(), meta.id)];
    if (!lib().spaces.some((s) => s.id === space)) refuse("That Space no longer exists.");
    const folder = folderIn(e.value, space), before = ids.map((id) => [id, { folderId: lib().docs[id].folderId, spaceId: lib().docs[id].spaceId }]);
    setLibrary((l) => ids.reduce((x, id) => L.patchDoc(x, id, { spaceId: space, ...(id === meta.id ? { folderId: folder ?? undefined } : {}) }), l));
    if (space !== lib().space.id) setLibrary(L.repairTabs);
    return { said: "Moved.", undo: () => setLibrary((l) => before.reduce((x, [id, patch]) => L.patchDoc(x, id, patch), l)) };
  },
  delete_document: async (p) => {
    await note(p.documentId, p.documentTitle);
    setLibrary((l) => L.trashDoc(l, p.documentId));
    setState({ panel: null });
    return { said: "Moved to Recently Deleted, where it stays for 30 days.", undo: () => setLibrary((l) => L.restoreDoc(l, p.documentId)) };
  },
  create_folder: (_p, e) => {
    const parent = e.value ?? null, name = checkFolder(lib(), { name: e.expectedText, parent, space: e.target });
    const siblings = lib().folders.filter((f) => (f.parentId ?? null) === parent && spaceOf(f) === e.target);
    const folder = { id: newId("f_"), name, color: FOLDER_COLOR, order: Math.max(-1, ...siblings.map((f) => f.order)) + 1, createdAt: nowMs(), spaceId: e.target, ...(parent ? { parentId: parent } : {}) };
    setLibrary((l) => ({ ...l, folders: [...l.folders, folder] }));
    return { said: `Created folder ${folder.id}.`, undo: () => {
      if (Object.values(lib().docs).some((m) => m.folderId === folder.id) || lib().folders.some((f) => f.parentId === folder.id)) refuse(`“${name}” isn't empty any more, so it was kept.`);
      setLibrary((l) => ({ ...l, folders: l.folders.filter((f) => f.id !== folder.id) }));
    } };
  },
  rename_folder: (_p, e) => {
    const f = lib().folders.find((x) => x.id === e.blockId) ?? refuse("The folder no longer exists.");
    const name = checkFolder(lib(), { name: e.expectedText, parent: f.parentId, space: spaceOf(f), except: f.id });
    patchFolder(f.id, { name });
    return { said: `Renamed the folder to “${name}”.`, undo: () => patchFolder(f.id, { name: f.name }) };
  },
  create_style: async (p, e) => {
    const { tokens } = parseStyle(e.value, lib().userStyles), style = { id: newId("u_"), name: e.expectedText.trim(), base: "paper", tokens, createdAt: nowMs() };
    const doc = p.documentId === "none" ? null : await note(p.documentId, p.documentTitle);
    setLibrary((l) => ({ ...l, userStyles: [...l.userStyles, style] }));
    if (doc) changeDoc(doc.id, { appearance: { ...doc.appearance, styleId: style.id, overrides: {} } });
    return { said: `Created the style “${style.name}”.`, undo: () => {
      if (doc && getState().docs[doc.id]?.appearance.styleId === style.id) changeDoc(doc.id, { appearance: doc.appearance });
      setLibrary((l) => ({ ...l, userStyles: l.userStyles.filter((s) => s.id !== style.id) }));
    } };
  },
};

/* ---------- Accepting ---------- */

const NO_NOTE = new Set(["new", "none"]);
/** Compares with the files, which are what the agent read. */
async function checkFresh(proposal) {
  const [{ action }] = proposal.edits?.length ? proposal.edits : [{}], onLibrary = NO_NOTE.has(proposal.documentId) || action === "rename_folder";
  const parts = onLibrary ? [] : partsOf(proposal), now = await api.agentRevisions(parts.map((p) => p.documentId));
  if (onLibrary && now.library !== proposal.expectedRevision) throw new Stale("Spaces or folders changed after the proposal was made.");
  const old = parts.find((p) => now.docs[p.documentId] !== p.expectedRevision);
  if (old) throw new Stale(`“${old.documentTitle || "Untitled"}” changed after the agent read it, so nothing was applied. The agent can read it again and propose afresh.`);
}
async function apply(proposal) {
  validateProposal(proposal);
  if (getState().readOnly) refuse("Draft is read-only right now.");
  const permission = permissionOf(lib().settings, proposal.client);
  if (!allowed(permission, isDestructive(proposal) ? "destructive" : "propose")) refuse(`${proposal.client ?? "This agent"} isn't allowed to make this change. See Settings › Agents.`);
  if (!(await flushAll())) refuse("Draft could not save your own changes. Nothing was applied.");
  await checkFresh(proposal);
  if (changesLibrary(proposal)) return LIBRARY[proposal.edits[0].action](proposal, proposal.edits[0]);
  const spaces = new Set(partsOf(proposal).map((p) => spaceOf(lib().docs[p.documentId] ?? refuse("The note is not available any more."))));
  if (spaces.size > 1) refuse("All notes in one proposal must be in one Space.");
  await switchSpace([...spaces][0]);
  return { said: "Applied in Draft.", undo: await applyToNotes(proposal) };
}

export async function undoAgentChange() {
  const { undo } = getState().agents;
  if (!undo) return;
  setAgents({ undo: null });
  if (await attempt("Not undone", async () => { await flushAll(); undo.run(); await flushAll(); return true; })) toast("The agent's change was undone");
}

export async function accept(proposal) {
  setState({ overlay: null });
  later.add(proposal.id);
  let outcome;
  try {
    const { said, undo } = await apply(proposal);
    if (!(await flushAll())) refuse("The change is in the window but could not be saved yet. Draft keeps trying.");
    setAgents({ undo: { text: proposal.instruction, run: undo } });
    outcome = ["accepted", said];
    toast(`Applied: ${proposal.instruction}`, { label: "Undo", run: undoAgentChange });
  } catch (e) {
    console.warn("Agent proposal:", e.message);
    outcome = [e instanceof Stale ? "stale" : "failed", message(e)];
    toast(`Not applied: ${message(e)}`);
  }
  await attempt("Could not record the outcome", () => api.agentSettle(proposal.id, ...outcome));
}
