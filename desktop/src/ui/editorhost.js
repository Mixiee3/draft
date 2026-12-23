// What the open editor may ask the app to do.
import { looksLikeMarkdown, markdownToBlocks } from "../core/mdparse.js";
import { tagColor } from "../core/tags.js";
import { parseDraftURL } from "../core/vaultindex.js";
import { getState, setState } from "./store.js";
import { attempt, openMenu, toast } from "./actions/feedback.js";
import { createChildPage, createDoc } from "./actions/library.js";
import { changeDoc, editorChanged, ensureDoc, setLibrary } from "./actions/save.js";
import { openDoc, openDocFrom, openView } from "./actions/tabs.js";
import { trashDoc } from "../core/library.js";

const api = window.draft;
const CALLOUT_ICONS = ["💡", "📌", "⚠️", "✅", "❗", "❓", "🔥", "⭐", "📝", "🎯", "💬", "🌱"];
const TOP_MARGIN = 96, BOTTOM_MARGIN = 72;
export const suggestKeys = { handle: null }; // set by the open menu

export function openTarget(href) {
  const inner = parseDraftURL(href);
  if (inner) openDoc(inner.doc, inner.block);
  else attempt("Could not open the link", () => api.openExternal(href));
}
export async function storeFile(file) {
  return attempt(`Could not add “${file.name || "file"}”`, async () => {
    const ext = /\.([a-z0-9]{1,8})$/i.exec(file.name ?? "")?.[1] ?? file.type.split("/")[1]?.replace("jpeg", "jpg").replace(/\W.*$/, "") ?? "bin";
    const assetId = await api.putAsset(new Uint8Array(await file.arrayBuffer()), ext);
    return { assetId, name: file.name || `Pasted.${ext}`, size: file.size, isImage: /^image\//.test(file.type) };
  });
}

export function makeHost(id, { look, scroller }) {
  const settings = () => getState().library.settings;
  return {
    readOnly: () => !!getState().readOnly,
    look, toast, storeFile,
    onUpdate(editor, docChanged) { if (docChanged) { editorChanged(); if (editor.look !== getState().docs[id]?.appearance) changeDoc(id, { appearance: editor.look }); } setState((s) => ({ editorTick: s.editorTick + 1 })); },
    onSuggest: (suggest) => setState({ suggest }),
    onSuggestKey: (event) => suggestKeys.handle?.(event) ?? false,
    tagRules: () => settings().tagRules, tagColor: (t) => tagColor(t, settings()),
    pickIcon: (rect, pick) => openMenu(rect, [{ emoji: CALLOUT_ICONS, pick }]),
    openDoc: (docId, blockId, event) => openDocFrom(event, docId, blockId),
    openCollection: (blockId) => openView({ kind: "collection", docId: id, section: blockId }),
    openSketch: (sketch, done) => setState({ overlay: { kind: "sketch", sketch, done } }),
    openTag: (tag) => openView({ kind: "tag", tag }), openLinkTarget: openTarget,
    openAsset: (assetId, name) => attempt("Could not open the file", () => api.openAsset(assetId, name ?? assetId)),
    editSketch(pos) { this.editor?.().sketch(pos); },
    showImage: (attrs) => setState({ overlay: { kind: "image", attrs } }),
    pickImage: () => attempt("Could not add the image", api.pickImage),
    pickFiles: async () => (await attempt("Could not add the files", api.pickFiles)) ?? [],
    parseMarkdown: (text) => (looksLikeMarkdown(text) ? markdownToBlocks(text) : null),
    createChildPage: ({ title, blocks }) => createChildPage(id, { title, blocks }),
    createDoc: (title) => createDoc({ title, open: false }),
    takePage: async (docId) => (await attempt("Could not open the page", () => ensureDoc(docId)))?.content.content ?? null,
    discardPage: (docId) => setLibrary((l) => trashDoc(l, docId)),
    copyLink(blockId) { api.copy(`draft://open?doc=${encodeURIComponent(id)}&block=${encodeURIComponent(blockId)}`); toast("Link copied"); },
    pageInfo: (docId) => { const m = getState().library.docs[docId]; return m && m.deletedAt == null ? m : null; },
    /** Where a gallery card's picture comes from; null without a cover. */
    pageCover: async (docId) => (await ensureDoc(docId).catch(() => null))?.appearance.cover ?? null,
    wantsLinkPreviews: () => settings().linkPreviews === true,
    linkPreview: (url) => api.linkPreview(url).catch((e) => { console.warn("No link preview:", e.message); return null; }),
    openLink: () => setState({ linkEditor: true }),
    scrollToCursor() {
      const box = scroller(), view = this.view?.();
      if (!box || !view) return;
      const at = view.coordsAtPos(view.state.selection.head), frame = box.getBoundingClientRect();
      if (at.top < frame.top + TOP_MARGIN) box.scrollTop -= frame.top + TOP_MARGIN - at.top;
      else if (at.bottom > frame.bottom - BOTTOM_MARGIN) box.scrollTop += at.bottom - frame.bottom + BOTTOM_MARGIN;
    },
  };
}
