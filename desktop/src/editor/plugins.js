// Editor behaviour that is not a command: find, menus while typing, placeholder and clicks on block parts.
import { Plugin, PluginKey, NodeSelection } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { findAll } from "../core/text.js";
import { findTags } from "../core/tags.js";
import { schema } from "./schema.js";

const N = schema.nodes;

/* ---------- Find ---------- */

export const findKey = new PluginKey("draftFind");

/** Positions of `term` in every text block; inline atoms and breaks count as one character. */
export function findInDoc(doc, term) {
  if (!term) return [];
  const out = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const text = node.textBetween(0, node.content.size, null, "\ufffc");
    for (const m of findAll(text, term)) out.push({ from: pos + 1 + m.from, to: pos + 1 + m.to });
    return false;
  });
  return out;
}

export function findPlugin() {
  const build = (doc, term, index) => {
    const matches = findInDoc(doc, term);
    const current = matches.length ? ((index % matches.length) + matches.length) % matches.length : 0;
    const deco = matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === current ? "find-hit current" : "find-hit" }));
    return { term, matches, current, deco: DecorationSet.create(doc, deco) };
  };
  return new Plugin({
    key: findKey,
    state: {
      init: (_, s) => build(s.doc, "", 0),
      apply(tr, old, _before, after) {
        const change = tr.getMeta(findKey);
        if (!change && (!tr.docChanged || !old.term)) return old;
        return build(after.doc, change?.term ?? old.term, change?.index ?? old.current);
      },
    },
    props: { decorations: (s) => findKey.getState(s).deco },
  });
}

/* ---------- Menus while typing: "/", "@", "[[" ---------- */

const TRIGGERS = [
  { kind: "slash", pattern: /(?:^|\s)(\/([\p{L}\d ]{0,24}))$/u },
  { kind: "doc", pattern: /(\[\[([^\]\n]{0,60}))$/ },
  { kind: "date", pattern: /(?:^|\s)(@([\p{L}\d :.,-]{0,30}))$/u },
];

export function triggerAt(state) {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code || schema.marks.code.isInSet($from.marks())) return null;
  const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 80), $from.parentOffset, null, "\ufffc");
  for (const { kind, pattern } of TRIGGERS) {
    const m = pattern.exec(before);
    if (m) return { kind, query: m[2], from: $from.pos - m[1].length, to: $from.pos };
  }
  return null;
}

/** Reports the open menu to the host; only typing opens one, so clicking behind a "/" does nothing. */
export function suggestPlugin(host) {
  let open = null, dismissed = null;
  const set = (view, next) => {
    if (!next && !open) return;
    open = next;
    host.onSuggest(next && { ...next, rect: view.coordsAtPos(next.from) });
  };
  return new Plugin({
    view: () => ({
      update(view, before) {
        const t = view.hasFocus() || open ? triggerAt(view.state) : null;
        if (!t || t.from === dismissed) { if (!t) dismissed = null; set(view, null); return; }
        const typed = !before.doc.eq(view.state.doc);
        if (typed || (open && open.from === t.from)) set(view, t); else set(view, null);
      },
      destroy() { if (open) host.onSuggest(null); },
    }),
    props: {
      handleKeyDown(view, event) {
        if (!open) return false;
        if (event.key === "Escape") { dismissed = open.from; set(view, null); return true; }
        return host.onSuggestKey(event);
      },
      handleDOMEvents: { blur(view) { setTimeout(() => { if (!view.isDestroyed && !view.hasFocus()) set(view, null); }, 150); return false; } },
    },
  });
}

/* ---------- Placeholder and tags ---------- */

export const placeholderPlugin = () => new Plugin({
  props: {
    decorations(state) {
      const { $from, empty } = state.selection;
      const only = state.doc.childCount === 1 && state.doc.firstChild.type === N.paragraph && !state.doc.firstChild.content.size;
      const node = $from.parent;
      const here = empty && node.type === N.paragraph && !node.content.size && $from.depth === 1;
      if (!only && !here) return null;
      const pos = only ? 0 : $from.before();
      return DecorationSet.create(state.doc, [Decoration.node(pos, pos + 2, { class: "is-empty", "data-placeholder": only ? "Start writing, or type / for blocks" : "Type / for blocks" })]);
    },
  },
});

const NO_TAGS_IN = ["code", "link", "docLink", "date"];
function tagDecorations(doc, from, to, host) {
  const out = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    let text = "";
    node.forEach((c) => { text += !c.isText || c.marks.some((m) => NO_TAGS_IN.includes(m.type.name)) ? " ".repeat(c.nodeSize) : c.text; });
    for (const t of findTags(text, host.tagRules())) out.push(Decoration.inline(pos + 1 + t.from, pos + 1 + t.to, { class: "d-tag", "data-tag": t.name, style: `--tag:${host.tagColor(t.name)}` }));
    return false;
  });
  return out;
}

export function tagPlugin(host) {
  const key = new PluginKey("draftTags");
  return new Plugin({
    key,
    state: {
      init: (_, s) => DecorationSet.create(s.doc, tagDecorations(s.doc, 0, s.doc.content.size, host)),
      apply(tr, old) {
        if (!tr.docChanged) return old;
        const start = tr.before.content.findDiffStart(tr.doc.content);
        const mapped = old.map(tr.mapping, tr.doc);
        if (start === null) return mapped;
        const end = Math.max(start, tr.before.content.findDiffEnd(tr.doc.content).b);
        const $a = tr.doc.resolve(Math.min(start, tr.doc.content.size)), $b = tr.doc.resolve(Math.min(end, tr.doc.content.size));
        const from = $a.depth ? $a.before(1) : Math.max(0, start - ($a.nodeBefore?.nodeSize ?? 0)), to = $b.depth ? $b.after(1) : Math.min(tr.doc.content.size, end + ($b.nodeAfter?.nodeSize ?? 0));
        return mapped.remove(mapped.find(from, to)).add(tr.doc, tagDecorations(tr.doc, from, to, host));
      },
    },
    props: { decorations: (s) => key.getState(s) },
  });
}

/* ---------- Clicks on checkboxes, triangles, callout icons, links and cards ---------- */

function ownerOf(view, dom, types) {
  const $pos = view.state.doc.resolve(view.posAtDOM(dom, 0));
  for (let d = $pos.depth; d > 0; d--) if (types.includes($pos.node(d).type.name)) return { node: $pos.node(d), pos: $pos.before(d) };
  const after = $pos.nodeAfter;
  return after && types.includes(after.type.name) ? { node: after, pos: $pos.pos } : null;
}
const setAttr = (view, { pos }, name, value) => view.dispatch(view.state.tr.setNodeAttribute(pos, name, value));

function partClicked(view, host, event) {
  const el = event.target;
  if (!(el instanceof Element)) return false;
  if (el.closest(".d-check")) {
    const at = ownerOf(view, el.closest(".d-task"), ["taskItem"]);
    if (at) setAttr(view, at, "checked", !at.node.attrs.checked);
    return !!at;
  }
  if (el.closest(".d-triangle")) {
    const at = ownerOf(view, el.closest(".d-toggle"), ["toggleItem"]);
    if (at) setAttr(view, at, "open", at.node.attrs.open === false);
    return !!at;
  }
  if (el.closest(".d-callout-icon")) {
    const at = ownerOf(view, el.closest(".d-callout"), ["callout"]);
    if (at) host.pickIcon(el.getBoundingClientRect(), (icon) => setAttr(view, at, "icon", icon));
    return !!at;
  }
  return false;
}

function followLink(host, event) {
  const el = event.target instanceof Element ? event.target : null;
  const link = el?.closest(".d-doclink");
  if (link) { host.openDoc(link.dataset.doc, link.dataset.block, event); return true; }
  const tag = el?.closest(".d-tag");
  if (tag && (event.ctrlKey || event.metaKey)) { host.openTag(tag.dataset.tag); return true; }
  const a = el?.closest("a[href]");
  if (a && (event.ctrlKey || event.metaKey)) { host.openLinkTarget(a.getAttribute("href")); return true; }
  return false;
}

export const clicksPlugin = (host) => new Plugin({
  props: {
    handleDOMEvents: {
      mousedown(view, event) {
        if (event.button !== 0 || !partClicked(view, host, event)) return false;
        event.preventDefault();
        return true;
      },
      click(_view, event) {
        if (event.target instanceof Element && event.target.closest("a")) event.preventDefault();
        return followLink(host, event);
      },
    },
    handleDoubleClickOn(view, _pos, node, nodePos) {
      if (node.type === N.file && node.attrs.assetId) { host.openAsset(node.attrs.assetId, node.attrs.name); return true; }
      if (node.type === N.image && node.attrs.sketch) { host.editSketch(nodePos); return true; }
      if (node.type === N.image) { view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, nodePos))); host.showImage(node.attrs); return true; }
      if (node.type === N.linkPreview && node.attrs.url) { host.openLinkTarget(node.attrs.url); return true; }
      return false;
    },
  },
});
