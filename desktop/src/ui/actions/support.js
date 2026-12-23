// Report a Problem, the log and Safe Mode.
import { liveDocs, trashedDocs } from "../../core/library.js";
import { getState, setState } from "../store.js";
import { attempt, closeMenu, confirm, toast } from "./feedback.js";

const api = window.draft, onOff = (on) => (on ? "on" : "off");
const twoFrames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

/** The picture is taken first: afterwards the report itself covers the window. */
export async function openReport() {
  closeMenu();
  await twoFrames();
  await attempt("Could not take the screenshot", api.reportScreenshot);
  setState({ crash: null, overlay: { kind: "report" } });
}

/** Numbers and switches only; the titles are given so that the main process can remove them from the text. */
export function reportFacts(attachments) {
  const { library, readOnly, safeMode, lastSaveAt } = getState(), s = library.settings, metas = Object.values(library.docs);
  return {
    counts: { notes: liveDocs(library).length, "deleted notes": trashedDocs(library).length, folders: library.folders.length, spaces: library.spaces.length, attachments },
    switches: {
      "read-only": readOnly ? "yes" : "no", "safe mode": safeMode ? "yes" : "no", "update checks": s.updateChecks ? "automatic" : "manual", "update channel": s.updateChannel, assistant: s.assistantProvider === "openai" ? "OpenAI API" : "local",
      "image search": onOff(s.onlineImageSearch), "link previews": onOff(s.linkPreviews), "reduce motion": onOff(s.reduceMotion), telemetry: "none (Draft has none)", "last save": lastSaveAt ? new Date(lastSaveAt).toISOString() : "none this session",
    },
    titles: metas.map((m) => m.title).filter(Boolean),
  };
}
export async function saveReport(text, withScreenshot) {
  const folder = await attempt("Couldn't save the report", () => api.saveReport(text, withScreenshot));
  if (!folder) return;
  setState({ overlay: null });
  toast(`Saved the report in “${folder.split(/[\\/]/).at(-2)}”. Nothing was sent.`, { label: "Show", run: () => attempt("Could not open the folder", () => api.showReport(folder)) });
}

export const showLog = () => attempt("Could not open the log", api.showLog);
export async function restartSafe({ ask = true } = {}) {
  if (!ask || (await confirm({ title: "Restart in Safe Mode?", text: "Draft saves, quits and opens your notes read-only. Open Draft normally to write again.", action: "Restart" }))) await attempt("Could not restart", api.restartSafe);
}
