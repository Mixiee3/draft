// Ordered schema migrations on raw JSON (Migrations.swift). Unknown fields survive every step.
import { newId, nowMs } from "./ids.js";
import { isObject } from "./json.js";
import { DOC_SCHEMA, LIBRARY_SCHEMA, normalizeLibrary } from "./model.js";
import { ensureBlockIds, plainText, walk } from "./blocks.js";

export class NewerSchemaError extends Error {
  constructor(what, found, supported) {
    super(`${what} was written by a newer Draft (schema ${found}; this app supports ${supported}). Draft opened it read-only so nothing is lost. Please update Draft.`);
    this.name = "NewerSchemaError";
  }
}

const docTable = (docs) => {
  const list = Array.isArray(docs) ? docs : isObject(docs) ? Object.values(docs) : [];
  return Object.fromEntries(list.filter((d) => isObject(d) && typeof d.id === "string").map((d) => [d.id, d]));
};

const librarySteps = {
  0: (raw) => ({
    space: { id: newId("s_"), name: "My Space" }, folders: [], tabs: [], expandedFolders: [], ...raw,
    docs: Object.fromEntries(Object.entries(docTable(raw.docs)).map(([id, d]) => [id, { title: "", styleId: "paper", ...d }])),
    schemaVersion: 1,
  }),
  1: (raw) => {
    const space = isObject(raw.space) ? raw.space : { id: newId("s_"), name: "My Space" };
    const own = (o) => (isObject(o) ? { ...o, spaceId: o.spaceId ?? space.id } : o);
    return {
      ...raw, space, spaces: raw.spaces ?? [space],
      docs: Object.fromEntries(Object.entries(raw.docs ?? {}).map(([k, v]) => [k, own(v)])),
      folders: (raw.folders ?? []).map(own), schemaVersion: 2,
    };
  },
};

const docSteps = {
  0: (raw) => {
    const createdAt = raw.createdAt ?? nowMs();
    return {
      title: "", appearance: { styleId: raw.styleId ?? "paper", overrides: {} }, updatedAt: createdAt, ...raw, createdAt,
      content: raw.content?.type === "doc" ? raw.content : { type: "doc", content: [{ type: "paragraph" }] },
      schemaVersion: 1,
    };
  },
};

function run(raw, target, steps, what) {
  const from = Number.isInteger(raw.schemaVersion) ? raw.schemaVersion : 0;
  if (from > target) throw new NewerSchemaError(what, from, target);
  let value = raw;
  for (let v = from; v < target; v++) value = steps[v](value);
  return { value, from };
}

function parseObject(text, what) {
  const raw = JSON.parse(text);
  if (!isObject(raw)) throw new Error(`${what} is not an object`);
  return raw;
}

export function migrateLibrary(text) {
  const { value, from } = run(parseObject(text, "library.json"), LIBRARY_SCHEMA, librarySteps, "The library");
  return { library: normalizeLibrary(value), migrated: from !== LIBRARY_SCHEMA, from };
}

export function migrateDoc(text) {
  const { value, from } = run(parseObject(text, "The document"), DOC_SCHEMA, docSteps, "A document");
  if (value.content?.type !== "doc" || typeof value.id !== "string") throw new Error("The document has no readable content");
  const appearance = { styleId: "paper", ...value.appearance, overrides: value.appearance?.overrides ?? {} };
  return { doc: { ...value, title: value.title ?? "", appearance, content: ensureBlockIds(value.content) }, migrated: from !== DOC_SCHEMA, from };
}

/** What a library migration changed besides the intended additions; empty means it is safe to write. */
export function libraryDifferences(text, library) {
  const raw = JSON.parse(text);
  const before = docTable(raw.docs);
  const out = [];
  if (Object.keys(before).sort().join() !== Object.keys(library.docs).sort().join()) out.push("Document list changed");
  for (const [id, old] of Object.entries(before)) {
    const now = library.docs[id];
    if (!now) continue;
    for (const k of ["title", "styleId", "folderId", "parentDocId", "deletedAt"]) {
      if (old[k] != null && old[k] !== now[k]) out.push(`${id}: ${k} changed`);
    }
    if (!now.spaceId) out.push(`${id}: no Space`);
  }
  const names = (fs) => (fs ?? []).map((f) => `${f.id}/${f.name}`).join();
  if (names(raw.folders) !== names(library.folders)) out.push("Folders changed");
  return out;
}

/** The same check for one document: its text and existing block ids must be unchanged. */
export function docDifferences(text, doc) {
  const old = JSON.parse(text).content;
  if (old?.type !== "doc") return [];
  const ids = (root) => { const s = new Set(); walk(root, (n) => { if (n.attrs?.id) s.add(n.attrs.id); }); return s; };
  const now = ids(doc.content);
  return [
    ...([...ids(old)].every((id) => now.has(id)) ? [] : [`${doc.id}: block ids changed`]),
    ...(plainText(old) === plainText(doc.content) ? [] : [`${doc.id}: text changed`]),
  ];
}
