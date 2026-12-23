// Task reminders, while Draft is open; off until they are turned on. The daily update check runs with them.
import { liveDocs, titleOf } from "../../core/library.js";
import { dueReminders } from "../../core/reminders.js";
import { allTasks } from "../../core/vaultindex.js";
import { getState } from "../store.js";
import { attempt } from "./feedback.js";
import { dailyUpdateCheck } from "./updates.js";

const api = window.draft, EVERY_MS = 20_000, SHOWN = 3;
const LAST_REMINDER = "draft-reminders-until";

export function remind(now = Date.now()) {
  const { library, index } = getState(), { reminders, reminderHour } = library.settings;
  const since = Number(localStorage.getItem(LAST_REMINDER)) || now;
  localStorage.setItem(LAST_REMINDER, String(now));
  if (!reminders) return;
  const due = dueReminders(allTasks(index, new Set(liveDocs(library).map((m) => m.id))), { since, now, hour: reminderHour });
  for (const { doc, task } of due.slice(0, SHOWN)) attempt("Could not show the reminder", () => api.notify(task.text || "Task", titleOf(library.docs[doc])));
  if (due.length > SHOWN) attempt("Could not show the reminder", () => api.notify(`${due.length - SHOWN} more tasks are due`, "Open Tasks to see them."));
}

export function watchReminders() {
  const look = () => { remind(); dailyUpdateCheck(); };
  look();
  setInterval(look, EVERY_MS);
  addEventListener("focus", look); // at once after the computer slept
}
