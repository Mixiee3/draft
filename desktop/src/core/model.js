// The library index and document shapes with their defaults (Model.swift). Unknown fields are kept.
import { newId, nowMs } from "./ids.js";
import { isObject } from "./json.js";

export const LIBRARY_SCHEMA = 2;
export const DOC_SCHEMA = 1;
export const SIDEBAR_SECTIONS = ["starred", "folders", "tags"];
export const DEFAULT_TAG_RULES = { ignoreHex: true, ignoreNumeric: true, custom: [] };
const DEFAULT_TINT = "#d9d4ca";

export const DEFAULT_SETTINGS = {
  theme: "system", accent: "#5b6cf0", useDocStyleForApp: true, reduceMotion: false, simplifyEffectsWithIncreaseContrast: false,
  completedTasks: "strike", updateChecks: false, updateChannel: "stable", libraryView: "gallery",
  sort: { key: "updatedAt", dir: "desc" }, railCollapsed: false, defaultStyleId: "paper", weekStart: 0, dayStartHour: 0,
  showDailyNotes: true, tagColors: {}, tagRules: DEFAULT_TAG_RULES, reminders: false, reminderHour: 9, calendarEvents: false,
  dateStyle: "chip", calendarFilter: "all", calendarShowCompleted: false, onlineImageSearch: false, linkPreviews: false,
  assistantProvider: "local", openAIModel: "gpt-6.1-sol", assistantPinned: true, paperFollowsAppearance: true, onboardingSeen: 0,
  sidebarHidden: [], sidebarOrder: SIDEBAR_SECTIONS, agentPermissions: {},
};
const SPACE_SCOPED = ["theme", "accent", "showDailyNotes", "dailyTemplateId", "dayStartHour", "tagRules", "tagColors"];

export const makeTab = (view) => ({ id: newId("t_"), view });
export const ALL_VIEW = { kind: "all" };
export const docView = (docId) => ({ kind: "doc", docId });

/** Values of the wrong JSON type fall back to the default, so one bad field cannot break the app. */
function withDefaults(raw, defaults) {
  const out = { ...defaults, ...(isObject(raw) ? raw : {}) };
  const fixed = Object.entries(defaults).filter(([k, d]) => out[k] == null || typeof out[k] !== typeof d || Array.isArray(out[k]) !== Array.isArray(d));
  return { ...out, ...Object.fromEntries(fixed) };
}

export function normalizeSettings(raw) {
  const s = withDefaults(raw, DEFAULT_SETTINGS);
  const order = s.sidebarOrder.filter((x, i, all) => SIDEBAR_SECTIONS.includes(x) && all.indexOf(x) === i);
  return {
    ...s, tagRules: withDefaults(s.tagRules, DEFAULT_TAG_RULES),
    sidebarOrder: [...order, ...SIDEBAR_SECTIONS.filter((x) => !order.includes(x))],
  };
}

export function normalizeMeta(raw, id) {
  const createdAt = raw.createdAt ?? nowMs();
  const updatedAt = raw.updatedAt ?? createdAt;
  return {
    title: "", starred: false, styleId: "paper", excerpt: "", searchText: "", words: 0, blocks: 0, tint: DEFAULT_TINT,
    ...Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== null)),
    id, createdAt, updatedAt, viewedAt: raw.viewedAt ?? updatedAt,
  };
}

export function normalizeLibrary(raw) {
  if (!isObject(raw.space) || typeof raw.space.id !== "string") throw new Error("The library has no Space");
  const spaces = Array.isArray(raw.spaces) ? raw.spaces : [raw.space];
  return {
    ...raw,
    spaces: spaces.some((s) => s.id === raw.space.id) ? spaces : [raw.space, ...spaces],
    folders: (raw.folders ?? []).map((f) => ({ order: 0, createdAt: nowMs(), ...f })),
    docs: Object.fromEntries(Object.entries(raw.docs ?? {}).filter(([, m]) => isObject(m)).map(([id, m]) => [id, normalizeMeta(m, id)])),
    settings: normalizeSettings(raw.settings),
    tabs: (raw.tabs ?? []).filter((t) => isObject(t?.view)),
    expandedFolders: raw.expandedFolders ?? [],
    userStyles: raw.userStyles ?? [],
  };
}

export function emptyLibrary() {
  const home = makeTab(ALL_VIEW);
  const space = { id: newId("s_"), name: "My Space" };
  return normalizeLibrary({ schemaVersion: LIBRARY_SCHEMA, space, spaces: [space], folders: [], docs: {}, tabs: [home], activeTabId: home.id, expandedFolders: [] });
}

export function emptyDoc({ id = newId("d_"), title = "", styleId = "paper", content = null, at = nowMs() } = {}) {
  return {
    schemaVersion: DOC_SCHEMA, id, title,
    content: { type: "doc", content: content ?? [{ type: "paragraph", attrs: { id: newId("b_") } }] },
    appearance: { styleId, overrides: {} }, createdAt: at, updatedAt: at,
  };
}

export const spaceScoped = (settings) => Object.fromEntries(SPACE_SCOPED.filter((k) => settings[k] != null).map((k) => [k, settings[k]]));

export function applySpaceSettings(settings, scoped) {
  if (!scoped) return settings;
  const { dailyTemplateId: _d, ...rest } = settings;
  return normalizeSettings({ ...rest, ...Object.fromEntries(Object.entries(scoped).filter(([, v]) => v != null)) });
}
