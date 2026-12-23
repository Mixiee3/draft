// Importing notes: Markdown, text, web pages, outlines and Draft's own exports. Nothing is written before Import is pressed.
import { DOMParser as PageParser } from "prosemirror-model";
import { ensureBlockIds, nodeText } from "../../core/blocks.js";
import { assetNames, readDraftExport } from "../../core/importing.js";
import { liveDocs, titleOf } from "../../core/library.js";
import { importedDoc } from "../../core/mdparse.js";
import { ALL_VIEW, emptyDoc } from "../../core/model.js";
import { pmToDraft } from "../../editor/adapter.js";
import { schema } from "../../editor/schema.js";
import { getState, setState } from "../store.js";
import { attempt, toast } from "./feedback.js";
import { addDoc } from "./library.js";
import { flushAll, setLibrary } from "./save.js";
import { openDoc, openView } from "./tabs.js";

const api = window.draft;
const plain = (title, content) => ({ doc: emptyDoc({ title, content: content.length ? ensureBlockIds({ type: "doc", content }).content : null, styleId: getState().library.settings.defaultStyleId }), meta: {} });

function webPage(source, name) {
  const page = new DOMParser().parseFromString(source, "text/html");
  page.querySelectorAll("script,style,noscript,template,nav").forEach((n) => n.remove());
  const [first, ...rest] = pmToDraft(PageParser.fromSchema(schema).parse(page.body)).content ?? [];
  const isTitle = first?.type === "heading" && (first.attrs?.level ?? 1) === 1;
  return plain((isTitle && nodeText(first)) || page.title.trim() || name, isTitle || !first ? rest : [first, ...rest]);
}
function outline(source, name) {
  const page = new DOMParser().parseFromString(source, "application/xml");
  if (page.querySelector("parsererror") || !page.querySelector("opml")) throw new Error(`“${name}” is not a readable OPML file.`);
  const items = (parent) => [...parent.children].filter((n) => n.localName === "outline");
  const item = (n) => { const text = n.getAttribute("text") ?? n.getAttribute("title") ?? "", below = items(n); return { type: "listItem", content: [{ type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) }, ...(below.length ? [{ type: "bulletList", content: below.map(item) }] : [])] }; };
  const top = items(page.querySelector("body") ?? page.documentElement);
  return plain(page.querySelector("head > title")?.textContent.trim() || name, top.length ? [{ type: "bulletList", content: top.map(item) }] : []);
}
const READERS = {
  json: ({ text }) => readDraftExport(text, getState().library),
  opml: ({ text, name }) => ({ notes: [outline(text, name)] }),
  html: ({ text, name }) => ({ notes: [webPage(text, name)] }), htm: (f) => READERS.html(f),
};
const markdown = ({ text, name }) => { const { title, content } = importedDoc(text, name); return { notes: [plain(title, content)] }; };

/** Lets the user pick files and shows what is in them. */
export const chooseImport = () => attempt("Could not import", async () => {
  if (getState().readOnly) { toast(getState().readOnly); return; }
  const files = await api.pickNotes();
  if (!files?.length) return;
  const read = files.map((f) => (READERS[f.type] ?? markdown)(f)), titles = new Set(liveDocs(getState().library).map((m) => titleOf(m).toLowerCase()));
  const notes = read.flatMap((r) => r.notes).map((n) => ({ ...n, exists: titles.has((n.doc.title || "Untitled").toLowerCase()) }));
  if (!notes.length) { toast("There are no notes in these files."); return; }
  const all = (key) => read.flatMap((r) => r[key] ?? []);
  setState({ overlay: { kind: "import", notes, folders: all("folders"), styles: all("styles"), unreadable: read.reduce((n, r) => n + (r.unreadable ?? 0), 0) } });
});

function neededFolders(folders, notes) {
  const byId = new Map(folders.map((f) => [f.id, f])), needed = new Set();
  for (const { meta } of notes) for (let id = meta.folderId; id && byId.has(id) && !needed.has(id); id = byId.get(id).parentId) needed.add(id);
  return folders.filter((f) => needed.has(f.id));
}

export const importNotes = (notes, { folders, styles }) => attempt("Could not import", async () => {
  setState({ overlay: null });
  const ids = new Set(notes.map((n) => n.doc.id)), { library } = getState(), space = library.space.id;
  const days = new Set(liveDocs(library).map((m) => m.dailyDate).filter(Boolean));
  setLibrary((l) => ({ ...l, folders: [...l.folders, ...neededFolders(folders, notes).map((f) => ({ order: 0, createdAt: Date.now(), ...f, spaceId: space }))], userStyles: [...l.userStyles, ...styles.filter((s) => notes.some((n) => n.doc.appearance.styleId === s.id))] }));
  for (const { doc, meta } of notes) addDoc(doc, { ...meta, spaceId: meta.template ? null : space, parentDocId: ids.has(meta.parentDocId) || library.docs[meta.parentDocId] ? meta.parentDocId : null, dailyDate: days.has(meta.dailyDate) ? null : meta.dailyDate });
  const names = assetNames(notes.map((n) => n.doc)), missing = names.length ? await api.importAssets(names) : 0;
  await flushAll();
  if (notes.length === 1) openDoc(notes[0].doc.id); else openView(ALL_VIEW);
  toast(`${notes.length} note${notes.length === 1 ? "" : "s"} imported${missing ? `, but ${missing} attachment${missing === 1 ? " was" : "s were"} missing` : ""}`);
});
