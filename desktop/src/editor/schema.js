// ProseMirror schema for Draft documents (docs/FORMAT.md, "Nodes" and "Marks").
// toDOM is used three times: in the editor, on the clipboard and in HTML/PDF exports.
import { Schema } from "prosemirror-model";

// Attributes any block may carry. Everything else a document holds stays in `_x` (see adapter.js).
const blockAttrs = ["id", "blockColor", "decoration", "textAlign", "align", "font", "variant"];
const HIDDEN = ["_x", "_s"]; // _x: unknown attributes; _s: shape flags (see adapter.js)
const HEX = /^#[0-9a-f]{3,8}$/i;
const SAFE_LINK = /^(https?:|mailto:|draft:)/i;
const ALIGN = ["left", "center", "right", "justify"];
const plainName = (s) => String(s).replace(/[^\w-]/g, "");
export const safeColor = (c) => (HEX.test(c ?? "") ? c : null);
export const assetURL = (id) => `draft-app://asset/${encodeURIComponent(id)}`;

const attrs = (...names) => Object.fromEntries([...blockAttrs, ...names, ...HIDDEN].map((n) => [n, { default: null }]));

function look(node, extraClass = "") {
  const a = node.attrs;
  const classes = [extraClass, a.decoration && a.decoration !== "none" && `deco deco-${plainName(a.decoration)}`, a.blockColor && "colored",
    a.font && `font-${plainName(a.font)}`, a.variant && `v-${plainName(a.variant)}`].filter(Boolean).join(" ");
  const align = a.textAlign ?? a.align;
  const style = [safeColor(a.blockColor) && `--bc:${a.blockColor}`, ALIGN.includes(align) && `text-align:${align}`].filter(Boolean).join(";");
  return { ...(a.id ? { "data-id": a.id } : {}), ...(classes ? { class: classes } : {}), ...(style ? { style } : {}) };
}

const atom = (name, extra, render) => ({
  group: "block", atom: true, selectable: true, draggable: true, attrs: attrs(...extra),
  toDOM: (n) => ["div", { ...look(n, `d-${name}`), contenteditable: "false" }, render(n)],
});
const box = (cls, checked) => ["span", { class: cls, contenteditable: "false", role: "checkbox", "aria-checked": String(checked) }];

function imageDOM(n) {
  const { width, assetId, src, alt, caption } = n.attrs;
  const url = assetId ? assetURL(assetId) : /^https?:/i.test(src ?? "") ? src : "";
  const style = `width:${Math.round(Math.min(1, Math.max(0.15, width || 1)) * 100)}%`;
  return ["figure", { class: `al-${plainName(n.attrs.align ?? "center")}` }, ["div", { class: "d-image-box", style }, ["img", { src: url, alt: alt ?? "", draggable: "false" }], ["span", { class: "d-resize" }]],
    ...(caption ? [["figcaption", caption]] : [])];
}

export function sizeText(bytes) {
  if (!Number.isFinite(bytes)) return "";
  const units = ["bytes", "KB", "MB", "GB"];
  const i = bytes < 1000 ? 0 : Math.min(3, Math.floor(Math.log10(bytes) / 3));
  return `${i ? (bytes / 1000 ** i).toFixed(1).replace(/\.0$/, "") : bytes} ${units[i]}`;
}

export const nodes = {
  doc: { content: "block*", attrs: { _x: { default: null }, _s: { default: null } } },
  paragraph: { group: "block", content: "inline*", attrs: attrs(), parseDOM: [{ tag: "p" }], toDOM: (n) => ["p", look(n), 0] },
  heading: {
    group: "block", content: "inline*", defining: true, attrs: attrs("level"),
    parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level: Math.min(level, 4) } })),
    toDOM: (n) => [`h${Math.min(Math.max(n.attrs.level || 1, 1), 4)}`, look(n), 0],
  },
  blockquote: { group: "block", content: "block+", defining: true, attrs: attrs(), parseDOM: [{ tag: "blockquote" }], toDOM: (n) => ["blockquote", look(n), 0] },
  codeBlock: {
    group: "block", content: "text*", marks: "", code: true, defining: true, attrs: attrs("language"),
    parseDOM: [{ tag: "pre", preserveWhitespace: "full" }], toDOM: (n) => ["pre", { ...look(n), spellcheck: "false" }, ["code", 0]],
  },
  callout: {
    group: "block", content: "block+", defining: true, attrs: attrs("icon"),
    toDOM: (n) => ["div", look(n, "d-callout"), ["span", { class: "d-callout-icon", contenteditable: "false" }, n.attrs.icon || "💡"], ["div", { class: "d-callout-body" }, 0]],
  },
  bulletList: { group: "block", content: "listItem+", attrs: attrs(), parseDOM: [{ tag: "ul" }], toDOM: (n) => ["ul", look(n), 0] },
  orderedList: {
    group: "block", content: "listItem+", attrs: attrs("start"),
    parseDOM: [{ tag: "ol", getAttrs: (d) => ({ start: d.start > 1 ? d.start : null }) }],
    toDOM: (n) => ["ol", { ...look(n), style: `${look(n).style ?? ""};--start:${(Number(n.attrs.start) || 1) - 1}` }, 0],
  },
  taskList: { group: "block", content: "taskItem+", attrs: attrs(), toDOM: (n) => ["ul", look(n, "d-tasks"), 0] },
  toggleList: { group: "block", content: "toggleItem+", attrs: attrs(), toDOM: (n) => ["div", look(n, "d-toggles"), 0] },
  listItem: { content: "paragraph block*", defining: true, attrs: attrs(), parseDOM: [{ tag: "li" }], toDOM: (n) => ["li", look(n), 0] },
  taskItem: {
    content: "paragraph block*", defining: true, attrs: attrs("checked", "due"),
    toDOM: (n) => ["li", look(n, n.attrs.checked ? "d-task done" : "d-task"), box("d-check", n.attrs.checked === true), ["div", { class: "d-item" }, 0]],
  },
  toggleItem: {
    content: "paragraph block*", defining: true, attrs: attrs("open"),
    toDOM: (n) => ["div", look(n, n.attrs.open === false ? "d-toggle closed" : "d-toggle"), ["span", { class: "d-triangle", contenteditable: "false" }], ["div", { class: "d-item" }, 0]],
  },
  horizontalRule: { ...atom("rule", [], () => ["hr"]), parseDOM: [{ tag: "hr" }] },
  pageBreak: atom("pagebreak", [], () => ["span", "Page break"]),
  image: { ...atom("image", ["assetId", "src", "alt", "caption", "width", "sketch"], imageDOM), parseDOM: [{ tag: "img[src^=http]", getAttrs: (d) => ({ src: d.getAttribute("src"), alt: d.alt || null }) }] },
  file: atom("file", ["assetId", "name", "size"], (n) => ["div", { class: "d-card" }, ["span", { class: "d-card-icon" }, "📎"], ["div", ["b", n.attrs.name || "File"], ["small", sizeText(n.attrs.size)]]]),
  pageCard: atom("pagecard", ["docId", "title", "presentation", "size", "preview", "titleNode"], (n) => ["div", { class: "d-card" }, ["span", { class: "d-card-icon" }, "▤"], ["b", n.attrs.title || "Untitled page"]]),
  linkPreview: atom("linkpreview", ["url", "title", "summary", "site"], (n) => ["div", { class: "d-card" }, ["span", { class: "d-card-icon" }, "🔗"],
    ["div", ["b", n.attrs.title || n.attrs.url || "Link"], ["small", n.attrs.summary || n.attrs.url || ""]]]),
  collection: atom("collection", ["data"], (n) => ["div", { class: "d-card" }, ["b", n.attrs.data?.name || "Collection"]]),
  table: { group: "block", content: "tableRow+", isolating: true, attrs: attrs(), parseDOM: [{ tag: "table" }], toDOM: (n) => ["div", look(n, "d-table"), ["table", ["tbody", 0]]] },
  tableRow: { content: "tableCell+", attrs: attrs(), parseDOM: [{ tag: "tr" }], toDOM: (n) => ["tr", look(n), 0] },
  tableCell: { content: "inline*", isolating: true, attrs: attrs(), parseDOM: [{ tag: "td" }, { tag: "th" }], toDOM: (n) => ["td", look(n), 0] },
  // Content this build does not understand: kept verbatim, shown as a placeholder (FORMAT.md rule 2).
  unknownBlock: {
    group: "block", atom: true, selectable: true, attrs: { raw: { default: null } },
    toDOM: (n) => ["div", { class: "d-unknown", contenteditable: "false" }, `Content from another Draft version (${n.attrs.raw?.type ?? "unknown"}), kept as it is`],
  },
  unknownInline: {
    group: "inline", inline: true, atom: true, attrs: { raw: { default: null } },
    toDOM: (n) => ["span", { class: "d-unknown", contenteditable: "false" }, `⟨${n.attrs.raw?.type ?? "?"}⟩`],
  },
  hardBreak: { group: "inline", inline: true, selectable: false, attrs: { _x: { default: null }, _s: { default: null } }, parseDOM: [{ tag: "br" }], toDOM: () => ["br"] },
  text: { group: "inline" },
};

const markAttrs = (...names) => Object.fromEntries([...HIDDEN, ...names].map((n) => [n, { default: null }]));
const EFFECT_ATTRS = ["kind", "color", "stops", "at", "angle", "focusX", "focusY", "intensity", "palette", "speed", "direction"];
const simple = (tag, parse) => ({ attrs: markAttrs(), parseDOM: parse, toDOM: () => [tag, 0] });

export const marks = {
  bold: simple("strong", [{ tag: "strong" }, { tag: "b" }, { style: "font-weight", getAttrs: (v) => /^(bold|[6-9]\d\d)$/.test(v) && null }]),
  italic: simple("em", [{ tag: "em" }, { tag: "i" }, { style: "font-style=italic" }]),
  underline: simple("u", [{ tag: "u" }]),
  strike: simple("s", [{ tag: "s" }, { tag: "del" }]),
  code: simple("code", [{ tag: "code" }]),
  highlight: { attrs: markAttrs("color"), parseDOM: [{ tag: "mark" }], toDOM: (m) => ["mark", { style: `background:${safeColor(m.attrs.color) ?? "#fff3a3"}` }, 0] },
  textStyle: { attrs: markAttrs("color"), toDOM: (m) => ["span", safeColor(m.attrs.color) ? { style: `color:${m.attrs.color}` } : {}, 0] },
  effect: { attrs: markAttrs(...EFFECT_ATTRS), toDOM: (m) => ["span", { class: `d-fx d-fx-${plainName(m.attrs.kind ?? "accent")}` }, 0] },
  link: {
    attrs: markAttrs("href"), inclusive: false,
    parseDOM: [{ tag: "a[href]", getAttrs: (d) => (SAFE_LINK.test(d.getAttribute("href")) ? { href: d.getAttribute("href") } : false) }],
    toDOM: (m) => ["a", { ...(SAFE_LINK.test(m.attrs.href ?? "") ? { href: m.attrs.href, title: m.attrs.href } : {}), rel: "noopener noreferrer" }, 0],
  },
  docLink: { attrs: markAttrs("docId", "blockId"), inclusive: false, toDOM: (m) => ["span", { class: "d-doclink", "data-doc": m.attrs.docId, ...(m.attrs.blockId ? { "data-block": m.attrs.blockId } : {}) }, 0] },
  date: { attrs: markAttrs("date"), inclusive: false, toDOM: (m) => ["span", { class: "d-date", "data-date": m.attrs.date }, 0] },
  // A text can carry several unknown marks, so this type does not exclude itself.
  unknownMark: { attrs: { raw: { default: null } }, excludes: "", toDOM: () => ["span", { class: "d-unknown-mark" }, 0] },
};

export const schema = new Schema({ nodes, marks });

// Node types that carry a stable block id (Sources/DraftCore/Blocks.swift, `blockTypes`).
export { BLOCK_TYPES as blockTypes } from "../core/blocks.js";
