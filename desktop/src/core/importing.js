// Draft's own export file as new documents (Import.swift, `draftJSON`). Ids already used in the vault get new
// ones and every reference follows.
import { walk } from "./blocks.js";
import { newId } from "./ids.js";
import { isObject } from "./json.js";
import { migrateDoc } from "./migrations.js";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const list = (v) => (Array.isArray(v) ? v.filter(isObject) : []);
const renames = (items, taken, prefix) => new Map(items.filter((x) => !ID.test(x.id) || taken.has(x.id)).map((x) => [x.id, newId(prefix)]));

function rewrite(node, id) {
  const attrs = node.attrs && { ...node.attrs, ...(node.type === "pageCard" ? { docId: id(node.attrs.docId) } : {}), ...(Array.isArray(node.attrs.data?.items) ? { data: { ...node.attrs.data, items: node.attrs.data.items.map((i) => ({ ...i, docId: id(i.docId) })) } } : {}) };
  const marks = node.marks?.map((m) => (m.type === "docLink" && m.attrs?.docId ? { ...m, attrs: { ...m.attrs, docId: id(m.attrs.docId) } } : m));
  return { ...node, ...(attrs ? { attrs } : {}), ...(marks ? { marks } : {}), ...(node.content ? { content: node.content.map((c) => rewrite(c, id)) } : {}) };
}

export function readDraftExport(text, library) {
  let root;
  try { root = JSON.parse(text); } catch (e) { throw new Error("This file is not valid JSON.", { cause: e }); }
  if (root?.format !== "draft-export") throw new Error("This is not a Draft export (draft-export.json).");
  const docs = list(root.docs).flatMap((d) => { try { return [migrateDoc(JSON.stringify(d)).doc]; } catch { return []; } }); // counted in `unreadable`
  const folders = list(root.folders).filter((f) => typeof f.id === "string" && typeof f.name === "string");
  const docIds = renames(docs, new Set(Object.keys(library.docs)), "d_"), folderIds = renames(folders, new Set(library.folders.map((f) => f.id)), "f_");
  const id = (x) => docIds.get(x) ?? x, folder = (x) => folderIds.get(x) ?? x;
  const metas = new Map(list(root.metas).map((m) => [m.id, m])), known = new Set(folders.map((f) => f.id));
  return {
    unreadable: list(root.docs).length - docs.length,
    notes: docs.map((d) => {
      const { starred = false, template, dailyDate, parentDocId, folderId } = metas.get(d.id) ?? {};
      return { doc: { ...d, id: id(d.id), content: rewrite(d.content, id) }, meta: { starred: starred === true, template, dailyDate, parentDocId: parentDocId && id(parentDocId), folderId: known.has(folderId) ? folder(folderId) : undefined } };
    }),
    folders: folders.map((f) => ({ ...f, id: folder(f.id), ...(f.parentId ? { parentId: known.has(f.parentId) ? folder(f.parentId) : undefined } : {}) })),
    styles: list(root.styles).filter((s) => typeof s.id === "string" && isObject(s.tokens) && !library.userStyles.some((u) => u.id === s.id)),
  };
}

/** Attachments the documents need. */
export function assetNames(docs) {
  const names = new Set();
  for (const d of docs) {
    walk(d.content, (n) => { if (typeof n.attrs?.assetId === "string") names.add(n.attrs.assetId); });
    const image = d.appearance.overrides?.backdrop?.image;
    if (d.appearance.cover?.assetId) names.add(d.appearance.cover.assetId);
    if (typeof image === "string" && image.startsWith("asset:")) names.add(image.slice(6));
  }
  return [...names];
}
