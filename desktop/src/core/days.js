// Calendar days as `yyyy-MM-dd` keys and natural-language dates typed after "@" (Linking.swift).
const ENGLISH = "en-GB";
let labelLocale = ENGLISH;
/** Names days in another language; null is English. */
export const setDayLocale = (locale) => { labelLocale = locale ?? ENGLISH; };
const DAY_MS = 86_400_000;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

const pad = (n) => String(n).padStart(2, "0");
const keyOf = (y, m, d) => `${String(y).padStart(4, "0")}-${pad(m)}-${pad(d)}`;
const utc = (key) => { const [y, m, d] = key.slice(0, 10).split("-").map(Number); return Date.UTC(y, m - 1, d); };
const fromUtc = (ms) => { const d = new Date(ms); return keyOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); };
const format = (key, options) => new Date(utc(key)).toLocaleDateString(labelLocale, { ...options, timeZone: "UTC" }).replace(",", "");

export const isDay = (key) => DAY_KEY.test(key) && fromUtc(utc(key)) === key;
export const dayKey = (d) => keyOf(d.getFullYear(), d.getMonth() + 1, d.getDate());
export const today = (now = new Date(), startHour = 0) => dayKey(new Date(now.getTime() - startHour * 3_600_000));
export const addDays = (key, n) => fromUtc(utc(key) + n * DAY_MS);
export const dayDistance = (a, b) => Math.round((utc(b) - utc(a)) / DAY_MS);
/** 1 = Sunday … 7 = Saturday. */
export const weekday = (key) => new Date(utc(key)).getUTCDay() + 1;

/** 1 = Sunday, 2 = Monday; 0 asks the system's locale. */
export function resolveWeekStart(setting) {
  if (setting === 1 || setting === 2) return setting;
  try {
    const locale = new Intl.Locale(new Intl.DateTimeFormat().resolvedOptions().locale);
    const info = locale.getWeekInfo?.() ?? locale.weekInfo;
    return ((info?.firstDay ?? 1) % 7) + 1;
  } catch { return 2; }
}

export function startOfWeek(key, weekStart = 0) {
  return addDays(key, -((weekday(key) - resolveWeekStart(weekStart) + 7) % 7));
}

function addMonths(key, n) {
  const [y, m, d] = key.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return keyOf(first.getUTCFullYear(), first.getUTCMonth() + 1, Math.min(d, last));
}

export const dayTitle = (key) => (isDay(key) ? format(key, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : key);

/** Today, Tomorrow, Yesterday, a weekday within a week, else "12 Nov". */
export function dayLabel(value, todayKey) {
  const key = value.slice(0, 10);
  if (!isDay(key)) return value;
  const n = dayDistance(todayKey, key);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  if (n > 1 && n < 7) return format(key, { weekday: "long" });
  return format(key, { day: "numeric", month: "short", ...(key.slice(0, 4) === todayKey.slice(0, 4) ? {} : { year: "numeric" }) });
}

/** The absolute label stored in a date chip: "Mon 9 Nov", "Mon 9 Nov 2027", "Mon 9 Nov 14:30". */
export function chipLabel(value, todayKey) {
  const key = value.slice(0, 10);
  if (!isDay(key)) return value;
  const year = key.slice(0, 4) === todayKey.slice(0, 4) ? {} : { year: "numeric" };
  return format(key, { weekday: "short", day: "numeric", month: "short", ...year }) + (value.length > 10 ? ` ${value.slice(-5)}` : "");
}

const indexByPrefix = (list, word, min) => (word.length >= min ? list.findIndex((x) => x.startsWith(word)) : -1);

function parseRelative(words, now) {
  if (words.length !== 3 || words[0] !== "in" || !/^\d+$/.test(words[1])) return null;
  const n = Number(words[1]);
  if (n >= 3650) return null;
  if (words[2].startsWith("day")) return addDays(now, n);
  if (words[2].startsWith("week")) return addDays(now, 7 * n);
  return words[2].startsWith("month") ? addMonths(now, n) : null;
}

function parseWeekday(words, now, weekStart) {
  const wd = indexByPrefix(WEEKDAYS, words.at(-1), 2) + 1;
  if (!wd || words.length > 2 || (words.length === 2 && !["this", "next"].includes(words[0]))) return null;
  if (words.length === 1) return addDays(now, ((wd - weekday(now) + 7) % 7) || 7);
  const inWeek = addDays(startOfWeek(now, weekStart), (wd - resolveWeekStart(weekStart) + 7) % 7);
  return words[0] === "next" ? addDays(inWeek, 7) : inWeek;
}

function parseMonthDay(words, now) {
  if (words.length < 2 || words.length > 3) return null;
  let month = null, day = null, year = null;
  for (const w of words) {
    if (/^\d+$/.test(w)) {
      const n = Number(w);
      if (n > 31) year = n; else if (day === null) day = n; else return null;
    } else {
      const m = indexByPrefix(MONTHS, w, 3);
      if (m < 0) return null;
      month = m + 1;
    }
  }
  if (!month || !day) return null;
  const key = keyOf(year ?? Number(now.slice(0, 4)), month, day);
  if (!isDay(key)) return null;
  return year === null && key < now ? keyOf(Number(now.slice(0, 4)) + 1, month, day) : key;
}

function parseDay(raw, now, weekStart) {
  const s = raw.toLowerCase().trim().replaceAll(",", " ");
  const words = s.split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  if (s.length >= 3) {
    if ("today".startsWith(s) || s === "now") return now;
    if ("tomorrow".startsWith(s) || s === "tmr") return addDays(now, 1);
    if ("yesterday".startsWith(s)) return addDays(now, -1);
  }
  if (s === "next week") return addDays(startOfWeek(now, weekStart), 7);
  if (s === "next month") return `${addMonths(now, 1).slice(0, 8)}01`;
  if (DAY_KEY.test(s)) return isDay(s) ? s : null;
  return parseRelative(words, now) ?? parseWeekday(words, now, weekStart) ?? parseMonthDay(words, now);
}

/** "tomorrow 3pm", "fri at 14:30", "nov 12" → `yyyy-MM-dd` or `yyyy-MM-ddTHH:mm`; null when not a date. */
export function parseDate(raw, now, weekStart = 0) {
  const low = raw.toLowerCase().trim();
  const m = /(?:^|\s+)(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(low);
  if (!m || (!m[2] && !m[3])) return parseDay(raw, now, weekStart);
  const hour = Number(m[1]), minute = Number(m[2] ?? 0);
  if (m[3] && (hour < 1 || hour > 12)) return null;
  const h = m[3] ? (hour % 12) + (m[3] === "pm" ? 12 : 0) : hour;
  if (h > 23 || minute > 59) return null;
  const rest = low.slice(0, m.index).trim();
  const day = rest ? parseDay(rest, now, weekStart) : now;
  return day && `${day}T${pad(h)}:${pad(minute)}`;
}

/** What the "@" menu offers: the parsed date first, then common choices. */
export function dateSuggestions(query, now, weekStart = 0) {
  const q = query.toLowerCase().trim();
  const words = ["today", "tomorrow", "yesterday", "next week", "next month", ...WEEKDAYS, ...WEEKDAYS.map((w) => `next ${w}`)];
  const picks = q ? words.filter((w) => w.startsWith(q)).slice(0, 6) : ["today", "tomorrow", "next monday"];
  return [...new Set([q ? parseDate(q, now, weekStart) : null, ...picks.map((w) => parseDate(w, now, weekStart))].filter(Boolean))];
}

const MINUTE = 60_000, HOUR = 3_600_000;
export function relativeTime(ms, now = Date.now()) {
  const d = now - ms;
  const unit = (n, name) => `${n} ${name}${n === 1 ? "" : "s"} ago`;
  if (d < MINUTE) return "just now";
  if (d < HOUR) return unit(Math.floor(d / MINUTE), "minute");
  if (d < DAY_MS) return unit(Math.floor(d / HOUR), "hour");
  if (d < 2 * DAY_MS) return "yesterday";
  if (d < 7 * DAY_MS) return unit(Math.floor(d / DAY_MS), "day");
  return new Date(ms).toLocaleDateString(LABEL_LOCALE, { day: "numeric", month: "short", year: "numeric" });
}
