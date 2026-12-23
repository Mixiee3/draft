// Task reminders and the daily update check. Both are off until they are turned on, and work while Draft is open.
import { liveDocs, titleOf } from "../../core/library.js";
import { dueReminders } from "../../core/reminders.js";
import { allTasks } from "../../core/vaultindex.js";
import { getState } from "../store.js";
import { attempt, toast } from "./feedback.js";

const api = window.draft, EVERY_MS = 20_000, DAY_MS = 24 * 3600_000, SHOWN = 3;
const LAST_REMINDER = "draft-reminders-until", LAST_UPDATE = "draft-update-check";

export function remind(now = Date.now()) {
  const { library, index } = getState(), { reminders, reminderHour } = library.settings;
  const since = Number(localStorage.getItem(LAST_REMINDER)) || now;
  localStorage.setItem(LAST_REMINDER, String(now));
  if (!reminders) return;
  const due = dueReminders(allTasks(index, new Set(liveDocs(library).map((m) => m.id))), { since, now, hour: reminderHour });
  for (const { doc, task } of due.slice(0, SHOWN)) attempt("Could not show the reminder", () => api.notify(task.text || "Task", titleOf(library.docs[doc])));
  if (due.length > SHOWN) attempt("Could not show the reminder", () => api.notify(`${due.length - SHOWN} more tasks are due`, "Open Tasks to see them."));
}

export const openDownload = (update) => attempt("Could not open the link", () => api.openExternal(update.url));
/** Returns the newer release, or null; the caller says so when the user asked. */
export async function checkUpdate() {
  const update = await api.checkUpdate();
  localStorage.setItem(LAST_UPDATE, String(Date.now()));
  return update;
}
async function dailyUpdateCheck() {
  if (!getState().library.settings.updateChecks || Date.now() - (Number(localStorage.getItem(LAST_UPDATE)) || 0) < DAY_MS) return;
  try {
    const update = await checkUpdate();
    if (update) toast(`Draft ${update.version} is available`, { label: "Download", run: () => openDownload(update) });
  } catch (e) { console.warn("Update check:", e.message); } // offline: tomorrow is soon enough, nobody asked
}

export function watchReminders() {
  const look = () => { remind(); dailyUpdateCheck(); };
  look();
  setInterval(look, EVERY_MS);
  addEventListener("focus", look); // at once after the computer slept
}
