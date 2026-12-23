// The open document's editor: ProseMirror set up for Draft, plus the actions menus and panels call.
import { baseKeymap, chainCommands, createParagraphNear, exitCode, liftEmptyBlock, newlineInCode, splitBlock } from "prosemirror-commands";
import { dropCursor } from "prosemirror-dropcursor";
import { gapCursor } from "prosemirror-gapcursor";
import { closeHistory, history, redo, undo } from "prosemirror-history";
import { undoInputRule } from "prosemirror-inputrules";
import { keymap } from "prosemirror-keymap";
import { Fragment, Slice } from "prosemirror-model";
import { EditorState, NodeSelection, Selection, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { blocksToMarkdown } from "../core/markdown.js";
import { nodeText } from "../core/blocks.js";
import { newId } from "../core/ids.js";
import { siteOf, soleURL } from "../core/online.js";
import { starterCollection } from "../core/collections.js";
import { draftToPM, pmToDraft } from "./adapter.js";
import { COMMANDS, setMark } from "./commands.js";
import { BlockSelection, blockSelectionPlugin, leaveBlocks, stepBlocks } from "./blockselection.js";
import { idsPlugin } from "./ids.js";
import { markdownRules } from "./inputrules.js";
import { clicksPlugin, findKey, findPlugin, placeholderPlugin, suggestPlugin, tagPlugin, triggerAt } from "./plugins.js";
import { schema } from "./schema.js";
import * as T from "./transforms.js";
import { markViews, nodeViews } from "./views.js";

const N = schema.nodes;
const CLIP = "application/x-draft-slice";

const hardBreak = (state, dispatch) => { dispatch?.(state.tr.replaceSelectionWith(N.hardBreak.create()).scrollIntoView()); return true; };
const leaveCode = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type !== N.codeBlock || $from.parentOffset !== $from.parent.content.size || !$from.parent.textContent.endsWith("\n\n")) return false;
  const tr = state.tr.delete($from.pos - 2, $from.pos);
  const after = tr.selection.$from.after();
  dispatch?.(tr.insert(after, N.paragraph.create()).setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView());
  return true;
};
/** Esc selects the block; Esc again returns to its text. */
const toggleBlockSelection = (state, dispatch) => {
  const { selection } = state;
  if (selection instanceof BlockSelection) return leaveBlocks(state, dispatch);
  if (selection instanceof NodeSelection && !selection.node.isAtom) { dispatch?.(state.tr.setSelection(Selection.near(state.doc.resolve(selection.from + 1)))); return true; }
  if (!selection.$from.depth && !selection.node) return false;
  const range = T.unitRange(selection), last = range.parent.child(range.endIndex - 1);
  dispatch?.(state.tr.setSelection(new BlockSelection(state.doc, range.start, range.end - last.nodeSize)));
  return true;
};
const toggleOpen = (state, dispatch) => {
  const at = T.itemAt(state.selection.$from);
  if (at?.item.type === N.toggleItem) { dispatch?.(state.tr.setNodeAttribute(state.selection.$from.before(at.depth), "open", at.item.attrs.open === false)); return true; }
  if (at?.item.type === N.taskItem) { dispatch?.(state.tr.setNodeAttribute(state.selection.$from.before(at.depth), "checked", !at.item.attrs.checked)); return true; }
  return false;
};
const codeTab = (state, dispatch) => { if (state.selection.$from.parent.type !== N.codeBlock) return false; dispatch?.(state.tr.insertText("  ")); return true; };
/** Every block command is an undo step of its own, however quickly the next one follows. */
const ownStep = (dispatch) => dispatch && ((tr) => dispatch(closeHistory(tr)));
const ifBlocks = (command) => (state, dispatch) => state.selection instanceof BlockSelection && command(state, ownStep(dispatch));
const swallow = () => true; // Tab never leaves the editor

const withLook = (doc, look) => doc.type.create({ ...doc.attrs, _look: look }, doc.content, doc.marks);
const SAME_CHANGE_MS = 1000;

export class DraftEditor {
  constructor({ mount, content, look = null, host, saved }) {
    this.host = host;
    const state = saved ?? EditorState.create({ doc: withLook(draftToPM(content), look), plugins: this.plugins() });
    this.view = new EditorView(mount, {
      state: saved ? state.reconfigure({ plugins: this.plugins() }) : state,
      nodeViews: nodeViews(host), markViews: markViews(host),
      attributes: { "aria-label": "Document text", spellcheck: "true" },
      dispatchTransaction: (tr) => this.dispatch(tr),
      handleDOMEvents: { copy: (v, e) => this.copy(v, e, false), cut: (v, e) => this.copy(v, e, true), paste: (v, e) => this.paste(v, e), drop: (v, e) => this.drop(v, e) },
      handleScrollToSelection: () => { host.scrollToCursor(); return true; },
      editable: () => !host.readOnly(),
    });
  }

  plugins() {
    const shortcuts = Object.fromEntries(COMMANDS.filter((c) => c.key).map((c) => [c.key, () => { c.run(this); return true; }]));
    return [
      suggestPlugin(this.host), markdownRules(),
      keymap({
        ...shortcuts, "Mod-z": undo, "Mod-Shift-z": redo, "Mod-y": redo, "Shift-Enter": chainCommands(exitCodeIfLast, hardBreak), "Mod-Enter": chainCommands(toggleOpen, exitCode),
        Enter: chainCommands(leaveBlocks, leaveCode, newlineInCode, T.enterInList, createParagraphNear, liftEmptyBlock, splitBlock),
        ArrowUp: stepBlocks(-1), ArrowDown: stepBlocks(1), "Shift-ArrowUp": stepBlocks(-1, true), "Shift-ArrowDown": stepBlocks(1, true), Delete: ifBlocks(T.deleteBlocks),
        Backspace: chainCommands(ifBlocks(T.deleteBlocks), undoInputRule, T.backspaceAtStart), Tab: chainCommands(T.nextCell(1), T.indent, codeTab, swallow),
        "Mod-Alt-Shift-ArrowUp": T.tableEdit("rowUp"), "Mod-Alt-Shift-ArrowDown": T.tableEdit("rowDown"), "Mod-Alt-Shift-ArrowLeft": T.tableEdit("colPrev"), "Mod-Alt-Shift-ArrowRight": T.tableEdit("colNext"),
        "Mod-Alt-ArrowDown": T.tableEdit("rowBelow"), "Mod-Alt-ArrowRight": T.tableEdit("colRight"),
        "Shift-Tab": chainCommands(T.nextCell(-1), T.outdent, swallow), Escape: toggleBlockSelection,
      }),
      keymap(baseKeymap), history({ newGroupDelay: 600 }), dropCursor({ color: "var(--accent)", width: 2 }), gapCursor(),
      idsPlugin(), blockSelectionPlugin(), findPlugin(), placeholderPlugin(), tagPlugin(this.host), clicksPlugin(this.host),
    ];
  }

  dispatch(tr) {
    const before = this.view.state;
    this.view.updateState(before.apply(tr));
    this.host.onUpdate(this, !before.doc.eq(this.view.state.doc));
  }

  get state() { return this.view.state; }
  exec(command) { const done = command(this.state, ownStep((tr) => this.view.dispatch(tr)), this.view); this.view.focus(); return done; }
  /**
   * Runs a command again and again as one undo step while `name` stays the same, as a slider or a colour field does.
   * The step before is taken back first, so the last value counts alone. The field keeps the focus.
   */
  live(name, command) {
    const { name: last, doc, at } = this.lastLive ?? {};
    if (last === name && doc === this.state.doc && Date.now() - at < SAME_CHANGE_MS) undo(this.state, (tr) => this.view.dispatch(tr));
    const before = this.state.doc;
    command(this.state, ownStep((tr) => this.view.dispatch(tr)), this.view);
    this.lastLive = this.state.doc === before ? null : { name, doc: this.state.doc, at: Date.now() };
  }
  get look() { return this.state.doc.attrs._look; }
  /** The page's appearance, undone with the text. Repeats of the same change (`kind`) within a second are one step. */
  setLook(look, kind) { this.live(`look:${kind}`, (state, dispatch) => dispatch(state.tr.setDocAttribute("_look", look))); }
  /** An appearance that was changed elsewhere: no undo step of this page. */
  syncLook(look) { if (this.look !== look) this.view.dispatch(this.state.tr.setDocAttribute("_look", look).setMeta("addToHistory", false)); }
  content() { return pmToDraft(this.state.doc); }
  /** Puts in changed content as one undo step. */
  replaceAll(content, look = this.look) { const { doc, tr } = this.state; ownStep((t) => this.view.dispatch(t))(tr.replaceWith(0, doc.content.size, draftToPM(content).content).setDocAttribute("_look", look)); }
  /** The selection widened to whole top-level blocks, or everything. Null when nothing is selected. */
  textRange(all = false) {
    const { doc, selection } = this.state;
    if (all) return { from: 0, to: doc.content.size };
    if (selection.empty) return null;
    const { $from, $to, from, to } = selection;
    return { from: $from.depth ? $from.before(1) : from, to: $to.depth ? $to.after(1) : to };
  }
  sliceOf({ from, to }) { return to <= this.state.doc.content.size ? this.state.doc.slice(from, to).content : null; }
  /** Puts blocks in place of a range, or after it, as one undo step. */
  placeBlocks(blocks, { from, to }, replace) {
    const nodes = draftToPM({ type: "doc", content: blocks }).content;
    ownStep((t) => this.view.dispatch(t))(replace ? this.state.tr.replaceWith(from, to, nodes) : this.state.tr.insert(Math.min(to, this.state.doc.content.size), nodes));
    this.view.focus();
  }
  undo() { this.exec(undo); }
  focus(where) {
    if (where) this.view.dispatch(this.state.tr.setSelection(where === "end" ? Selection.atEnd(this.state.doc) : Selection.atStart(this.state.doc)));
    this.view.focus();
  }
  destroy() { this.view.destroy(); }
  /** Redraw nested pages, effects and tags after the page's look or the library changed. */
  redraw() { this.view.setProps({ nodeViews: nodeViews(this.host), markViews: markViews(this.host) }); }

  posOfBlock(id) {
    let found = null;
    this.state.doc.descendants((n, pos) => { if (found === null && n.attrs.id === id) found = pos; return found === null; });
    return found;
  }
  domOfBlock(id) { const pos = this.posOfBlock(id); return pos === null ? null : this.view.nodeDOM(pos); }
  setTaskChecked(id, checked) { const pos = this.posOfBlock(id); if (pos !== null) this.view.dispatch(this.state.tr.setNodeAttribute(pos, "checked", checked)); }
  putCursorIn(id) {
    const pos = this.posOfBlock(id);
    if (pos !== null) this.view.dispatch(this.state.tr.setSelection(Selection.near(this.state.doc.resolve(pos + 1))));
  }

  /* ---------- Clipboard and files ---------- */

  copy(view, event, cut) {
    if (view.state.selection.empty) return false;
    const slice = view.state.selection.content();
    const { dom, text } = view.serializeForClipboard(slice);
    const isBlocks = slice.content.childCount > 1 || !slice.content.firstChild?.isTextblock;
    event.preventDefault();
    event.clipboardData.setData("text/html", dom.innerHTML);
    event.clipboardData.setData("text/plain", isBlocks ? this.markdownOf(slice.content).trimEnd() : text);
    event.clipboardData.setData(CLIP, JSON.stringify(slice.toJSON()));
    if (cut) view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta("uiEvent", "cut"));
    return true;
  }

  paste(view, event) {
    const data = event.clipboardData;
    const inCode = view.state.selection.$from.parent.type.spec.code;
    if (data.files.length && !data.getData("text/html")) { event.preventDefault(); this.addFiles([...data.files]); return true; }
    const own = data.getData(CLIP);
    if (own && !inCode) {
      try {
        const slice = Slice.fromJSON(schema, JSON.parse(own));
        slice.content.forEach((n) => n.check());
        view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta("paste", true));
        event.preventDefault();
        return true;
      } catch (e) { console.warn("Pasting as plain content:", e.message); }
    }
    const text = data.getData("text/plain").trim();
    if (/^https?:\/\/\S+$/.test(text) && !view.state.selection.empty) { event.preventDefault(); this.exec(setMark("link", { href: text })); return true; }
    const alone = soleURL(text), { $from } = view.state.selection;
    if (alone && this.host.wantsLinkPreviews() && $from.depth === 1 && !$from.parent.content.size && $from.parent.type === N.paragraph) { event.preventDefault(); this.insertLinkPreview(alone); return true; }
    const md = !inCode && !data.getData("text/html") && text.includes("\n") && this.host.parseMarkdown(text);
    if (md) { event.preventDefault(); this.insertContent(md); return true; }
    return false;
  }

  /** The card is there at once with the address; what the page says about itself follows without an undo step. */
  async insertLinkPreview(url) {
    const site = siteOf(url), id = newId("b_");
    this.exec(T.insertBlock(N.linkPreview.create({ id, url, title: site, site })));
    const found = await this.host.linkPreview(url);
    const pos = found && !this.view.isDestroyed ? this.posOfBlock(id) : null;
    if (pos === null) return;
    const { title, summary, site: name } = found;
    this.view.dispatch(this.state.tr.setNodeMarkup(pos, null, { ...this.state.doc.nodeAt(pos).attrs, title, summary, site: name }).setMeta("addToHistory", false));
  }

  drop(view, event) {
    if (!event.dataTransfer?.files.length) return false;
    event.preventDefault();
    const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
    if (at) view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(at.pos))));
    this.addFiles([...event.dataTransfer.files]);
    return true;
  }

  async addFiles(files) {
    for (const file of files) {
      const added = await this.host.storeFile(file);
      if (added) this.insertAsset(added);
    }
  }
  insertAsset({ assetId, name, size, isImage }) {
    this.exec(T.insertBlock(isImage ? N.image.create({ assetId, alt: name }) : N.file.create({ assetId, name, size })));
  }
  /** Opens the drawing sheet for a new sketch, or for the one at `pos`; Done is one undo step. */
  sketch(pos = null) {
    const old = pos === null ? null : this.state.doc.nodeAt(pos);
    this.host.openSketch(old?.attrs.sketch ?? null, ({ assetId, sketch }) => {
      if (!old) { this.exec(T.insertBlock(N.image.create({ assetId, alt: "Sketch", sketch }))); return; }
      const now = this.posOfBlock(old.attrs.id);
      if (now === null) { this.host.toast("That sketch is no longer in the document."); return; }
      this.view.dispatch(closeHistory(this.state.tr).setNodeMarkup(now, null, { ...this.state.doc.nodeAt(now).attrs, assetId, sketch }));
      this.view.focus();
    });
  }
  async insertImage() { const a = await this.host.pickImage(); if (a) this.insertAsset({ ...a, isImage: true }); }
  async insertFiles() { for (const a of await this.host.pickFiles()) this.insertAsset(a); }

  /** Draft blocks (JSON) in place of an empty paragraph, or after the current block. */
  insertContent(blocks) {
    const { $from, from, to } = this.state.selection;
    const nodes = draftToPM({ type: "doc", content: blocks }).content;
    const inline = nodes.childCount === 1 && nodes.firstChild.type === N.paragraph;
    const tr = closeHistory(this.state.tr);
    if (inline) tr.replaceWith(from, to, nodes.firstChild.content);
    else if (!$from.parent.content.size && $from.depth === 1) tr.replaceWith($from.before(), $from.after(), nodes);
    else tr.insert($from.depth ? $from.after(1) : to, nodes);
    this.view.dispatch(tr.scrollIntoView());
  }

  /* ---------- Menus while typing ---------- */

  typeTrigger(text) {
    const { $from } = this.state.selection;
    const gap = $from.parentOffset && !/\s$/.test($from.parent.textBetween(0, $from.parentOffset, null, " ")) ? " " : "";
    this.view.focus();
    this.view.dispatch(this.state.tr.insertText(gap + text));
  }
  /** Replace the typed "/query", "@query" or "[[query" with `make(tr, from)`. */
  completeSuggestion(make) {
    const t = triggerAt(this.state);
    if (!t) return;
    const tr = closeHistory(this.state.tr).delete(t.from, t.to);
    this.view.dispatch(make ? make(tr, t.from) : tr);
    this.view.focus();
  }
  insertLinked(markType, attrs, label) {
    this.completeSuggestion((tr, from) => tr.insert(from, [schema.text(label, [schema.marks[markType].create(attrs)]), schema.text(" ")]).setSelection(TextSelection.create(tr.doc, from + label.length + 1)));
  }

  /* ---------- Colours, find ---------- */

  setColor(type, color) { if (color) this.lastColor = { type, color }; this.exec(setMark(type, color ? { color } : null)); }
  reapplyColor() { if (this.lastColor) this.setColor(this.lastColor.type, this.lastColor.color); }

  find(term, index = 0) {
    this.view.dispatch(this.state.tr.setMeta(findKey, { term, index }).setMeta("addToHistory", false));
    const { matches, current } = findKey.getState(this.state);
    return { count: matches.length, current, match: matches[current] ?? null };
  }
  findState() { const { matches, current, term } = findKey.getState(this.state); return { count: matches.length, current, term, match: matches[current] ?? null }; }
  replaceMatch(text, all = false) {
    const { matches, current } = findKey.getState(this.state);
    const targets = all ? [...matches].reverse() : matches.slice(current, current + 1);
    if (!targets.length) return 0;
    const tr = closeHistory(this.state.tr);
    for (const { from, to } of targets) { if (text) tr.insertText(text, from, to); else tr.delete(from, to); }
    this.view.dispatch(tr);
    return targets.length;
  }

  /* ---------- Blocks and nested pages ---------- */

  selectedBlocks() {
    const range = T.unitRange(this.state.selection);
    const content = this.state.doc.slice(range.start, range.end).content;
    return T.isList(range.parent) ? Fragment.from(range.parent.type.create({ ...range.parent.attrs, id: null }, content)) : content;
  }
  markdownOf(fragment = this.selectedBlocks()) {
    const blocks = fragment.content.map((n) => pmToDraft(n)).map((n) => (n.type === "text" ? { type: "paragraph", content: [n] } : n));
    return blocksToMarkdown(blocks);
  }
  copyBlockLink() { const id = this.selectedBlocks().firstChild?.attrs.id ?? this.state.selection.$from.parent.attrs.id; if (id) this.host.copyLink(id); }

  insertSeparator(variant) { this.exec(T.insertBlock(N.horizontalRule.create({ variant }))); }
  insertCollection() { this.exec(T.insertBlock(N.collection.create({ data: starterCollection() }))); }

  async insertPage(presentation) {
    const page = await this.host.createChildPage({ title: "", blocks: null });
    if (!page) return;
    this.exec(T.insertBlock(N.pageCard.create({ docId: page.id, title: "", presentation })));
    this.host.openDoc(page.id);
  }

  async groupIntoPage() {
    const range = T.unitRange(this.state.selection);
    if (range.depth > 0 && !T.isList(range.parent)) { this.host.toast("Select whole blocks to group them."); return; }
    const blocks = this.selectedBlocks().content.map(pmToDraft);
    const [first, ...rest] = blocks;
    const isTitle = ["paragraph", "heading"].includes(first.type) && nodeText(first).trim();
    const title = isTitle ? nodeText(first).replaceAll("\n", " ") : "";
    const doc = this.state.doc;
    const page = await this.host.createChildPage({ title, blocks: isTitle ? rest : blocks });
    if (!page) return;
    if (doc !== this.state.doc) { this.host.toast("The page changed meanwhile. Nothing was grouped."); this.host.discardPage(page.id); return; }
    const card = N.pageCard.create({ docId: page.id, title, presentation: "page", ...(isTitle ? { id: first.attrs?.id, titleNode: first } : {}) });
    const whole = T.isList(range.parent);
    const from = whole ? this.state.doc.resolve(range.start).before(1) : range.start;
    const tr = closeHistory(this.state.tr);
    if (!whole) tr.replaceWith(range.start, range.end, card);
    else if (range.startIndex === 0 && range.endIndex === range.parent.childCount && range.depth === 1) tr.replaceWith(from, range.end + 1, card);
    else { tr.delete(range.start, range.end); tr.insert(tr.mapping.map(this.state.doc.resolve(range.start).after(1)), card); }
    this.view.dispatch(tr);
    this.host.toast("Grouped into a page");
  }

  async ungroupPage() {
    const { selection } = this.state;
    const node = selection.node ?? null;
    if (node?.type !== N.pageCard) { this.host.toast("Select a nested page first (click beside it, or press Esc)."); return; }
    const blocks = await this.host.takePage(node.attrs.docId);
    const now = this.state.selection;
    if (!blocks || !now.node?.eq(node)) return;
    const title = node.attrs.titleNode ?? { type: "paragraph", content: node.attrs.title ? [{ type: "text", text: node.attrs.title }] : undefined };
    const nodes = draftToPM({ type: "doc", content: [title, ...blocks] }).content;
    this.view.dispatch(closeHistory(this.state.tr).replaceWith(now.from, now.to, nodes).scrollIntoView());
    this.host.discardPage(node.attrs.docId);
  }
}

function exitCodeIfLast(state, dispatch) { return state.selection.$from.parent.type === N.codeBlock && exitCode(state, dispatch); }
