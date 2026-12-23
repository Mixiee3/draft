// Changes to the vault's files underneath the page: the page stops writing, the files change, the page starts again.
import { getState, setState } from "../store.js";
import { attempt, toast } from "./feedback.js";
import { flushAll } from "./save.js";
import { syncSettled } from "./sync.js";

const api = window.draft, AFTER = "draft-after-reload";
export const saveFirst = async () => { if (getState().library && !(await flushAll())) throw new Error("Your last changes could not be saved yet."); };

/** Neither the page's own saves nor a sync round may cross a repair. */
async function whileFrozen(work) {
  await saveFirst();
  const { readOnly } = getState();
  setState({ readOnly: "Draft is repairing your notes." });
  try { await syncSettled(); return await work(); } catch (e) { setState({ readOnly }); throw e; }
}
/** Runs `work`, which returns a backup's name for Undo, and starts the page again with a message. */
export const changeVault = (work, message) => whileFrozen(async () => {
  const undo = await work();
  sessionStorage.setItem(AFTER, JSON.stringify(undo ? { message, undo } : { message: "There was nothing to change." }));
  await api.reload();
});
export const undoChange = (name) => attempt("Could not undo", () => whileFrozen(async () => {
  await api.undoRepair(name);
  sessionStorage.setItem(AFTER, JSON.stringify({ message: "Put back the files from before the change." }));
  await api.reload();
}));
export function tellAfterReload() {
  const text = sessionStorage.getItem(AFTER);
  sessionStorage.removeItem(AFTER);
  if (!text) return;
  const { message, undo } = JSON.parse(text);
  toast(message, undo ? { label: "Undo", run: () => undoChange(undo) } : null);
}
