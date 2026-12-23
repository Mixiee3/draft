// One sync round from the page: save everything, take in the other computers' changes, publish.
import { ensureBlockIds } from "../../core/blocks.js";
import { sameJSON } from "../../core/json.js";
import { adoptSpaces, applyChanges, libraryEntities, metaPart, split } from "../../core/sync/entities.js";
import { indexEntry } from "../../core/vaultindex.js";
import { getState, setState } from "../store.js";
import { confirm, toast } from "./feedback.js";
import { activeEditor, flushAll, forgetDocs, setLibrary } from "./save.js";

const EVERY = 30_000, SOON = 1_500;
const api = window.draft;
let running = null, again = false;
const setSync = (patch) => setState((s) => ({ sync: { ...s.sync, ...patch } }));

/** True when the user changed this entry after the round started; it then waits for the next round. */
function changedMeanwhile(before) {
  const now = getState(), was = libraryEntities(before.library), is = libraryEntities(now.library);
  return (key) => {
    const [kind, id] = split(key);
    if (kind !== "doc") return !sameJSON(was.get(key), is.get(key));
    const editor = activeEditor();
    return now.docs[id] !== before.docs[id] || (editor?.id === id && editor.dirty) || !sameJSON(metaPart(before.library.docs[id]), metaPart(now.library.docs[id]));
  };
}

async function write(changes) {
  const docs = changes.filter(([k]) => k.startsWith("doc:")).map(([k, v]) => [split(k)[1], v]);
  const gone = docs.filter(([, v]) => !v).map(([id]) => id), ready = docs.filter(([, v]) => v).map(([id, v]) => [id, { ...v.doc, content: ensureBlockIds(v.doc.content) }]);
  // The page first, in one step: nothing can be typed into an old version after this line.
  setLibrary((lib) => applyChanges(lib, changes));
  const { library } = getState(), rules = library.settings.tagRules;
  setState((s) => ({
    docs: { ...s.docs, ...Object.fromEntries(ready.filter(([id]) => s.docs[id])) },
    index: { ...s.index, entries: { ...s.index.entries, ...Object.fromEntries(ready.map(([id, doc]) => [id, indexEntry(doc, { daily: library.docs[id]?.dailyDate ?? null, rules })])) } },
  }));
  forgetDocs(gone);
  for (const [id, doc] of ready) await api.saveDoc(getState().docs[id] ?? doc);
  if (!(await flushAll())) throw new Error("The changes from your other computers could not be saved.");
  for (const id of gone) await api.purgeDoc(id);
}

async function round(allowMassDeletion) {
  if (!(await flushAll())) throw new Error("Your own changes could not be saved yet.");
  const spaces = await api.syncSpaces();
  if (spaces) {
    const adopted = adoptSpaces(getState().library, spaces);
    if (adopted !== getState().library) { setLibrary(() => adopted); if (!(await flushAll())) throw new Error("The library could not be saved."); }
  }
  const before = getState(), result = await api.syncPrepare(allowMassDeletion);
  if (result.stopped) return result;
  const busy = changedMeanwhile(before), skipped = result.changes.map(([k]) => k).filter(busy);
  if (result.changes.length > skipped.length) await write(result.changes.filter(([k]) => !skipped.includes(k)));
  const sent = await api.syncCommit(skipped);
  return { ...result, ...sent, again: skipped.length > 0 };
}

function tell({ merged }) {
  const clashes = merged.filter((m) => m.conflict);
  if (clashes.length === 1) toast(`“${clashes[0].title || "Untitled"}” was changed on two computers. The newer text is shown; both versions are in its history.`);
  if (clashes.length > 1) toast(`${clashes.length} documents were changed on two computers. The newer text is shown; both versions are in their history.`);
}

/** Runs now, or once more after the round that is running. */
export function syncNow({ allowMassDeletion = false } = {}) {
  if (!getState().sync.on || getState().readOnly) return Promise.resolve();
  if (running) { again = true; return running; }
  setSync({ busy: true });
  running = (async () => {
    try {
      const result = await round(allowMassDeletion);
      if (result.stopped) { setSync({ error: result.stopped, stopped: true }); return; }
      tell(result);
      again ||= result.again;
      setSync({ error: null, stopped: false, at: Date.now(), waiting: result.waiting, devices: result.devices, missing: result.missing });
    } catch (e) {
      console.warn("Sync:", e.message);
      setSync({ error: e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""), stopped: false });
    } finally { running = null; setSync({ busy: false }); if (again) { again = false; setTimeout(syncNow, SOON); } }
  })();
  return running;
}

/** Resolves when no round is running. */
export const syncSettled = () => running ?? Promise.resolve();

export async function startSync(folder, key = null) {
  const config = await api.syncStart(folder, key);
  setSync({ ...config, on: true, error: null, at: null, waiting: [], devices: [] });
  await syncNow();
}
export async function stopSync() {
  if (!(await confirm({ title: "Turn off sync on this computer?", text: "Your notes stay here and on your other computers. They just stop being kept the same.", action: "Turn Off" }))) return;
  await running;
  await api.syncStop();
  setState({ sync: { on: false } });
}
export async function allowDeletion() {
  if (await confirm({ title: "Delete these notes on all computers?", text: `${getState().sync.error} Continue only if you deleted them yourself.`, action: "Delete Everywhere", danger: true })) await syncNow({ allowMassDeletion: true });
}

/** After the start: a round now, every half minute, and when the window comes to the front. */
export async function watchSync() {
  const config = await api.syncStatus();
  if (config) setSync({ ...config, on: true });
  syncNow();
  setInterval(syncNow, EVERY);
  addEventListener("focus", () => syncNow());
}
