// The parts of a vault that travel between computers, each with a key: doc:<id>, folder:<id>, space:<id>, style:<id>.
// What belongs to one computer stays there: tabs, window, theme, when a note was last viewed, agent permissions.
import { applyDerived } from "../blocks.js";
import { isObject } from "../json.js";
import { repairTabs } from "../library.js";
import { applySpaceSettings, normalizeMeta } from "../model.js";

const LOCAL_META = ["id", "title", "updatedAt", "viewedAt", "excerpt", "searchText", "words", "blocks", "tint", "styleId"];
const SHARED_SETTINGS = ["showDailyNotes", "dailyTemplateId", "dayStartHour", "tagRules", "tagColors"];

const pick = (o, keep) => Object.fromEntries(Object.entries(o ?? {}).filter(([k, v]) => v != null && keep(k)));
export const metaPart = (meta) => pick(meta, (k) => !LOCAL_META.includes(k));
const settingsPart = (settings) => pick(settings, (k) => SHARED_SETTINGS.includes(k));

/** Everything in the library except documents. */
export function libraryEntities(lib) {
  const spaces = lib.spaces.map((s) => {
    const active = s.id === lib.space.id;
    return [`space:${s.id}`, { id: s.id, name: active ? lib.space.name : s.name, settings: settingsPart(active ? lib.settings : s.settings) }];
  });
  return new Map([...spaces, ...lib.folders.map((f) => [`folder:${f.id}`, pick(f, () => true)]), ...(lib.userStyles ?? []).map((s) => [`style:${s.id}`, s])]);
}
export const docEntity = (doc, meta) => ({ doc, meta: metaPart(meta) });
export const split = (key) => { const i = key.indexOf(":"); return [key.slice(0, i), key.slice(i + 1)]; };

const put = (list, id, value) => (value === null ? list.filter((x) => x.id !== id) : list.some((x) => x.id === id) ? list.map((x) => (x.id === id ? value : x)) : [...list, value]);

function putSpace(lib, id, value) {
  const active = id === lib.space.id;
  if (value === null) {
    const used = active || Object.values(lib.docs).some((m) => m.spaceId === id) || lib.folders.some((f) => f.spaceId === id);
    return used ? lib : { ...lib, spaces: lib.spaces.filter((s) => s.id !== id) };
  }
  const old = lib.spaces.find((s) => s.id === id) ?? {};
  const spaces = put(lib.spaces, id, { ...old, id, name: value.name, settings: { ...pick(old.settings, (k) => !SHARED_SETTINGS.includes(k)), ...value.settings } });
  if (!active) return { ...lib, spaces };
  return { ...lib, spaces, space: { ...lib.space, name: value.name }, settings: applySpaceSettings(lib.settings, value.settings) };
}
function putDoc(lib, id, value) {
  if (value === null) return { ...lib, docs: Object.fromEntries(Object.entries(lib.docs).filter(([k]) => k !== id)) };
  const old = lib.docs[id] ?? {};
  const meta = normalizeMeta({ ...pick(old, (k) => LOCAL_META.includes(k)), ...value.meta, updatedAt: value.doc.updatedAt }, id);
  return { ...lib, docs: { ...lib.docs, [id]: applyDerived(meta, value.doc, lib.userStyles) } };
}

/** Follows `parentOf` up from every entry; the smallest id of each circle loses its parent. */
function circles(ids, parentOf) {
  const cut = new Set();
  for (const start of ids) {
    const path = [];
    for (let id = start; id && !path.includes(id) && !cut.has(id); id = parentOf(id)) {
      path.push(id);
      const next = parentOf(id);
      if (path.includes(next)) cut.add(path.slice(path.indexOf(next)).sort()[0]);
    }
  }
  return cut;
}
const without = (o, key) => { const { [key]: _gone, ...rest } = o; return rest; };

/** Two moves that were fine alone can clash together: circles, lost parents, two notes for one day. */
function settle(lib) {
  const inCircle = circles(Object.keys(lib.docs).sort(), (id) => lib.docs[id]?.parentDocId);
  const days = new Map();
  const docs = Object.fromEntries(Object.keys(lib.docs).sort().map((id) => {
    let m = lib.docs[id];
    if (m.parentDocId && (inCircle.has(id) || !lib.docs[m.parentDocId])) m = without(m, "parentDocId");
    if (m.dailyDate && m.deletedAt == null) {
      const day = `${m.spaceId}:${m.dailyDate}`;
      if (days.has(day)) m = without(m, "dailyDate"); else days.set(day, id); // the second one stays as an ordinary note
    }
    return [id, m];
  }));
  const folderCircle = circles(lib.folders.map((f) => f.id).sort(), (id) => lib.folders.find((f) => f.id === id)?.parentId);
  const folders = lib.folders.map((f) => (f.parentId && (folderCircle.has(f.id) || !lib.folders.some((x) => x.id === f.parentId)) ? without(f, "parentId") : f));
  return repairTabs({ ...lib, docs, folders });
}

/** The library with `changes` ([key, value or null for deleted]) put in. */
export function applyChanges(library, changes) {
  const rank = { style: 0, folder: 1, doc: 2, space: 3 }; // spaces last: a deleted one must be empty by then
  const sorted = [...changes].sort(([a], [b]) => rank[split(a)[0]] - rank[split(b)[0]]);
  const next = sorted.reduce((lib, [key, value]) => {
    const [kind, id] = split(key);
    if (value !== null && !isObject(value)) throw new Error(`Damaged sync entry ${key}`);
    if (kind === "doc") return putDoc(lib, id, value);
    if (kind === "space") return putSpace(lib, id, value);
    return kind === "folder" ? { ...lib, folders: put(lib.folders, id, value) } : { ...lib, userStyles: put(lib.userStyles ?? [], id, value) };
  }, library);
  return settle(next);
}

/** Before the first sync: a Space here with the same name as one there is the same Space. */
export function adoptSpaces(library, remote) {
  const taken = new Set(library.spaces.map((s) => s.id)), ids = new Map();
  for (const s of library.spaces) {
    const name = s.id === library.space.id ? library.space.name : s.name;
    const twin = remote.find((r) => r.name === name && !taken.has(r.id) && ![...ids.values()].includes(r.id));
    if (twin && !remote.some((r) => r.id === s.id)) ids.set(s.id, twin.id);
  }
  if (!ids.size) return library;
  const first = library.spaces[0].id, to = (id) => ids.get(id ?? first) ?? id ?? first;
  return {
    ...library, space: { ...library.space, id: to(library.space.id) }, spaces: library.spaces.map((s) => ({ ...s, id: to(s.id) })),
    folders: library.folders.map((f) => ({ ...f, spaceId: to(f.spaceId) })),
    docs: Object.fromEntries(Object.entries(library.docs).map(([id, m]) => [id, { ...m, spaceId: to(m.spaceId) }])),
  };
}
