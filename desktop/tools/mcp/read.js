// What an agent can read. Always fresh from disk, never migrating or writing anything but the activity list.
import { findBlock, nodeText } from "../../src/core/blocks.js";
import { collectionOf, display } from "../../src/core/collections.js";
import { isDark } from "../../src/core/color.js";
import { BLOCK_EFFECTS, TEXT_EFFECTS } from "../../src/core/effects.js";
import { foldersIn, fullPath, refuse, SEPARATORS } from "../../src/core/agents/edits.js";
import { revisionOf } from "../../src/core/agents/store.js";
import { inlineMarkdown, renderMarkdown } from "../../src/core/markdown.js";
import { rank } from "../../src/core/rank.js";
import { builtInStyles, presetStyles } from "../../src/core/styles-data.js";
import { indexEntry } from "../../src/core/vaultindex.js";
import { PRINCIPLES, RECIPE, TEXT_EFFECT_USES } from "./list.js";

const ITEMS = { listItem: "bulletList", taskItem: "taskList", toggleItem: "toggleList" };
const LISTED = new Set(["paragraph", "heading", "codeBlock", "image", "file", "pageCard", "table", "collection", "linkPreview", "horizontalRule", "pageBreak", ...Object.keys(ITEMS)]);
const MOST_DOCS = 500, MOST_HITS = 50, MOST_CHARACTERS = 100_000;
const clamp = (n, low, high) => Math.max(low, Math.min(n, high));

export const spaceId = (lib, id) => (id === undefined ? lib.space.id : lib.spaces.some((s) => s.id === id) ? id : refuse("Space not found."));
const live = (lib, space) => Object.values(lib.docs).filter((m) => (m.spaceId ?? lib.spaces[0]?.id) === space && m.deletedAt == null && m.template == null);
/** Only notes the user can see: nothing deleted and no templates. */
export function readable(lib, id) {
  const m = Object.hasOwn(lib.docs, id) ? lib.docs[id] : null;
  return m && m.deletedAt == null && m.template == null ? m : refuse("The document ID is invalid, or the note is deleted or a template.");
}
export async function openNote({ store, lib }, id) { readable(lib, id); return store.doc(id); }

const markdownOf = (node, lib) => renderMarkdown({ title: "", content: { type: "doc", content: [ITEMS[node.type] ? { type: ITEMS[node.type], content: [node] } : node] } }, { assetPath: () => "", pageTitle: (id) => lib.docs[id]?.title || "Untitled" }).markdown;

/** Every block that edits can name. A list item stands for its own text; items nested in it follow on their own. */
function blocksOf(root, lib) {
  const out = [];
  const visit = (n) => {
    const item = !!ITEMS[n.type], nested = item ? (n.content ?? []).slice(1) : n.content ?? [];
    if (LISTED.has(n.type) && n.attrs?.id) {
      const own = item ? { ...n, content: n.content?.slice(0, 1) } : n;
      const rows = n.type === "table" ? { rows: (n.content ?? []).map((r) => ({ id: r.attrs?.id ?? "", cells: (r.content ?? []).map((c) => ({ id: c.attrs?.id ?? "", text: nodeText(c), markdown: inlineMarkdown(c.content, { lossy: new Set() }) })) })) } : {};
      const { data, ...attrs } = n.attrs; // a collection's data has its own tool
      out.push({ id: n.attrs.id, type: n.type, text: nodeText(own), markdown: markdownOf(own, lib), attrs, ...rows });
      if (!item) return;
    }
    nested.forEach(visit);
  };
  visit(root);
  return out;
}

function collection(lib, node) {
  const c = node?.type === "collection" ? collectionOf(node) : null;
  if (!c) refuse("This block isn't a collection.");
  const title = (id) => lib.docs[id]?.title ?? "";
  return {
    name: c.name, fields: c.fields.map(({ id, name, type, options = [] }) => ({ id, name, type, options })),
    views: c.views.map(({ id, name, type, sort = [], filters = [], match = "all", groupBy = "", visible = [] }) => ({ id, name, type, sort, filters: filters.map(({ field, op, value = "" }) => ({ field, op, value })), match, groupBy, visible })),
    items: c.items.map((i) => ({ id: i.id, page_id: i.docId, title: title(i.docId), values: Object.fromEntries(c.fields.map((f) => [f.name, display(c, i, f.id, title)])) })),
  };
}

async function search({ store, lib }, { query, space_id, limit = 10 }) {
  const docs = live(lib, spaceId(lib, space_id)), rules = lib.settings.tagRules;
  const entries = await Promise.all(docs.map(async (m) => {
    try { return [m.id, indexEntry(await store.doc(m.id), { daily: m.dailyDate ?? null, rules })]; } catch (e) { console.error(`${m.id}: ${e.message}`); return null; }
  }));
  const hits = rank(query, Object.fromEntries(entries.filter(Boolean)), Object.fromEntries(docs.map((m) => [m.id, m.title])), { limit: clamp(limit, 1, MOST_HITS) });
  return hits.map((h) => ({ document_id: h.docId, block_id: h.blockId, title: lib.docs[h.docId].title, text: h.text, score: h.score }));
}

const looks = (list) => list.map((s) => ({ id: s.id, name: s.name, separator: s.tokens.separator, dark_page: isDark(s.tokens.pageColor) }));
const guide = (lib) => ({
  built_in_styles: looks(builtInStyles), background_styles: looks(presetStyles), saved_styles: looks(lib.userStyles), separator_styles: SEPARATORS,
  text_emphasis: ["bold", "italic", "underline", "strike", "code", "highlight", "text_color", "text_effect"],
  text_effects: TEXT_EFFECTS.map(({ kind, name }) => ({ value: kind, name, use_for: TEXT_EFFECT_USES[kind] })),
  block_treatments: ["quote", "callout", "decoration", "block_color", "font", "align"], block_effects: BLOCK_EFFECTS.map(({ kind, name, use }) => ({ value: kind, name, use_for: use })),
  principles: PRINCIPLES, recipe_make_it_look_better: RECIPE,
});

/** Each gets { store, lib } and the checked arguments, and returns text or something to write as JSON. */
export const READ = {
  draft_list_spaces: ({ lib }) => lib.spaces.map(({ id, name }) => ({ id, name })),
  draft_list_documents: ({ lib }, a) => live(lib, spaceId(lib, a.space_id)).sort((x, y) => y.updatedAt - x.updatedAt).slice(0, clamp(a.limit ?? 100, 1, MOST_DOCS)).map((m) => ({ id: m.id, title: m.title, updated_at: m.updatedAt, excerpt: m.excerpt ?? "" })),
  draft_search: search,
  draft_read_document: async (at, a) => renderMarkdown(await openNote(at, a.document_id), { assetPath: () => "", pageTitle: (id) => at.lib.docs[id]?.title || "Untitled" }).markdown.slice(0, clamp(a.max_characters ?? 30_000, 100, MOST_CHARACTERS)),
  draft_read_structure: async (at, a) => { const doc = await openNote(at, a.document_id); return { documentId: doc.id, title: doc.title, revision: revisionOf(doc), styleId: doc.appearance?.styleId ?? "paper", blocks: blocksOf(doc.content, at.lib) }; },
  draft_read_block: async (at, a) => markdownOf(findBlock((await openNote(at, a.document_id)).content, a.block_id) ?? refuse("The block was not found in that document."), at.lib),
  draft_document_revision: async (at, a) => revisionOf(await openNote(at, a.document_id)),
  draft_formatting_guide: ({ lib }) => guide(lib),
  draft_read_collection: async (at, a) => collection(at.lib, findBlock((await openNote(at, a.document_id)).content, a.block_id)),
  draft_list_folders: ({ lib }, a) => { const space = spaceId(lib, a.space_id); return foldersIn(lib, space).map((f) => ({ id: f.id, name: f.name, parent_id: f.parentId ?? "", path: fullPath(lib, f.id, space) })); },
  draft_request_status: async ({ store }, a) => { const p = await store.load(a.request_id); return { request_id: p.id, status: p.status, result: p.result ?? "" }; },
};
