// Updates (Updater.swift): checked when asked or once a day, downloaded on a click, installed when the user says so.
import { getState, setState } from "../store.js";
import { attempt, confirm, toast } from "./feedback.js";

const api = window.draft, DAY_MS = 24 * 3600_000, WRITING_MS = 60_000, LAST = "draft-update-check", SKIPPED = "draft-update-skipped";
export const CHANNELS = [["stable", "Stable"], ["beta", "Beta"], ["development", "Development"]];
const channel = () => getState().library.settings.updateChannel;
const set = (patch) => setState((s) => ({ update: { ...s.update, ...patch } }));
const problemOf = (e) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
const show = () => setState({ overlay: { kind: "update" } });
export const close = () => setState({ overlay: null });

async function check(skipped) {
  const found = await api.checkUpdate(channel(), skipped), checkedAt = Date.now();
  localStorage.setItem(LAST, String(checkedAt));
  set({ checkedAt, found, phase: found ? "available" : "none" });
  return found;
}
export async function checkNow() {
  show();
  if (["downloading", "ready"].includes(getState().update.phase)) return;
  set({ phase: "checking" });
  try { await check(null); } catch (e) { console.warn("Update check:", e.message); set({ phase: "failed", problem: problemOf(e) }); }
}
export async function dailyUpdateCheck() {
  const { library, update } = getState();
  if (!library.settings.updateChecks || ["downloading", "ready"].includes(update.phase) || Date.now() - (Number(localStorage.getItem(LAST)) || 0) < DAY_MS) return;
  try {
    const found = await check(localStorage.getItem(SKIPPED));
    if (found) toast(`Draft ${found.version} is available`, { label: "Show", run: show });
  } catch (e) { console.warn("Update check:", e.message); } // offline: tomorrow is soon enough, nobody asked
}
export const watchUpdates = () => api.on("update", ({ progress }) => { if (getState().update.phase === "downloading") set({ progress }); });

export function skip() { localStorage.setItem(SKIPPED, getState().update.found.version); set({ phase: null }); close(); }
export async function download() {
  set({ phase: "downloading", progress: 0 });
  try { set({ phase: (await api.downloadUpdate()) ? "ready" : "available" }); } catch (e) { set({ phase: "failed", problem: problemOf(e) }); }
}
export const cancelDownload = () => attempt("Could not cancel", api.cancelUpdate);
export const openPage = () => attempt("Could not open the link", async () => { await api.openExternal(getState().update.found.url); close(); });

const isWriting = () => Object.values(getState().library.docs).some((m) => Date.now() - m.updatedAt < WRITING_MS);
export const installOnQuit = () => attempt("Couldn't install the update", async () => { await api.installUpdate(false); close(); toast("Draft will update when you quit."); });
export async function installNow() {
  if (isWriting() && !(await confirm({ title: "You're writing right now", text: "Draft saves everything first, then quits and starts the installer. Choose Install on Quit to keep writing.", action: "Install Now" }))) return;
  await attempt("Couldn't install the update", () => api.installUpdate(true));
}
