// When to remind about dated tasks (Linking.swift, `Reminders`). The app must be open: nothing runs in the background.
const LATEST_MS = 24 * 3600_000;

/** Local time of a task's reminder; a task with only a date reminds at `hour`. */
export function reminderTime(due, hour) {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/.exec(due ?? "");
  if (!m) return null;
  const [, y, mo, d, h, min] = m;
  return new Date(Number(y), Number(mo) - 1, Number(d), h === undefined ? hour : Number(h), Number(min ?? 0)).getTime();
}

/** Open tasks whose reminder came up after `since` and not later than `now`; what a closed app missed counts for one day. */
export function dueReminders(tasks, { since, now, hour }) {
  const from = Math.max(since, now - LATEST_MS);
  return tasks.filter(({ task }) => !task.checked).map((t) => ({ ...t, at: reminderTime(t.task.due, hour) }))
    .filter(({ at }) => at !== null && at > from && at <= now).sort((a, b) => a.at - b.at);
}
