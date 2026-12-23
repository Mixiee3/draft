// Controls that float over the page: selection toolbar, "/" "@" "[[" menus, table bar and block handle.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { NodeSelection } from "prosemirror-state";
import { BlockSelection } from "../editor/blockselection.js";
import { chipLabel, dateSuggestions, dayLabel, parseDate } from "../core/days.js";
import { effectCss, SPECTRUM_SPEEDS, TEXT_EFFECTS } from "../core/effects.js";
import { liveDocs, titleOf } from "../core/library.js";
import { spectrumPalettes } from "../core/styles-data.js";
import { includesFolded } from "../core/text.js";
import { clearFormatting, commandById, keyLabel, markActive, markAttrs, setMark, slashCommands } from "../editor/commands.js";
import { dropBlock, isItem, tableAt, tableEdit, unitRange } from "../editor/transforms.js";
import { getState, setState, useStore } from "./store.js";
import { activeEditor } from "./actions/save.js";
import { openMenu } from "./actions/feedback.js";
import { createDoc, todayKey } from "./actions/library.js";
import { openTarget, suggestKeys } from "./editorhost.js";
import { Icon } from "./icons.jsx";
import { cx, px, Swatches, useFloating, useOutside } from "./widgets.jsx";

export const HIGHLIGHTS = ["#fff3a3", "#e3f7a8", "#c6f1d6", "#c9ecf7", "#cfdcfb", "#e2d6fb", "#fbd3e9", "#ffd9c7", "#e4e2dd", "#ffe08a", "#ffb8a8", "#b2e5e0"];
export const TEXT_COLORS = ["#2f5bd3", "#7b4fd6", "#c2366b", "#c75a1d", "#4f7d33"];
export const BLOCK_COLORS = ["#8f8e8a", "#b9bcc2", "#d3d6db", "#9d9bf2", "#a8c1f5", "#a9dde8", "#a9e2c0", "#dcaaf0", "#f0a8b3", "#f5cfa0", "#d9c7a8", "#f5e48f"];
const editorNow = () => activeEditor()?.editor;
const runCommand = (id) => () => { const e = editorNow(); if (e) commandById(id).run(e); };
const item = (id, extra) => { const c = commandById(id); return { label: c.title, icon: c.icon, hint: keyLabel(c.key), run: runCommand(id), ...extra }; };

const SEPARATOR_STYLES = [["line", "Line"], ["strong", "Strong"], ["dotted", "Dotted"], ["dots", "Dots"], ["wave", "Wave"], ["tape", "Tape"]];
export const insertMenu = () => ["insert.page", "insert.card", "insert.image", "insert.file", "insert.table", "insert.collection", "insert.sketch", "insert.divider", "insert.pagebreak", "insert.date", "insert.doclink"].flatMap((id) => (id === "insert.divider" ? [item(id), { label: "Choose separator style…", icon: "alignJustify", items: SEPARATOR_STYLES.map(([variant, label]) => ({ label, run: () => editorNow()?.insertSeparator(variant) })) }] : [item(id)]));
export const turnInto = () => ["block.body", "block.title", "block.subtitle", "block.heading", "block.strong", "block.caption", "block.quote", "block.callout", "block.code", "list.bullet", "list.ordered", "list.task", "list.toggle"].map((id) => item(id, { checked: !!commandById(id).active?.(editorNow().state) }));
export const blockMenu = () => [
  { label: "Turn Into", icon: "type", items: turnInto() }, item("block.duplicate"), item("block.moveUp"), item("block.moveDown"), item("block.moveTop"), item("block.moveBottom"), "-",
  item("block.group"), ...(editorNow().state.selection.node?.type.name === "pageCard" ? [item("block.ungroup")] : []), item("block.copyLink"), "-", item("block.delete", { danger: true }),
];

/* ---------- Selection toolbar ---------- */

function selectionRect(view) {
  const { from, to } = view.state.selection;
  const a = view.coordsAtPos(from), b = view.coordsAtPos(to, -1);
  const sameLine = Math.abs(a.top - b.top) < 4;
  return { left: sameLine ? a.left : Math.min(a.left, b.left), right: sameLine ? b.right : Math.max(a.right, b.right), top: a.top, bottom: b.bottom };
}

function LinkForm({ editor, close }) {
  const ref = useRef(null);
  const current = markAttrs(editor.state, "link")?.href ?? "";
  useEffect(() => { ref.current.focus(); ref.current.select(); }, []);
  const save = (e) => {
    e.preventDefault();
    const raw = ref.current.value.trim();
    const href = !raw || /^(https?:|mailto:|draft:)/i.test(raw) ? raw : raw.includes("@") && !raw.includes("/") ? `mailto:${raw}` : `https://${raw}`;
    close();
    editor.exec(setMark("link", href ? { href } : null));
    editor.view.focus();
  };
  return (
    <form className="link-form" onSubmit={save} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); close(); editor.focus(); } }}>
      <Icon name="link" size={15} /><input ref={ref} defaultValue={current} placeholder="Paste or type a link" aria-label="Link address" />
      {current && <button type="button" className="icon-btn" title="Open link" aria-label="Open link" onClick={() => openTarget(current)}><Icon name="external" size={14} /></button>}
      {current && <button type="button" className="icon-btn" title="Remove link" aria-label="Remove link" onClick={() => { close(); editor.exec(setMark("link", null)); }}><Icon name="close" size={14} /></button>}
      <button type="submit" className="button small">Save</button>
    </form>
  );
}

function ColorsPopover({ editor }) {
  const { state } = editor;
  return (
    <div className="pop">
      <h5>Highlight</h5><Swatches label="Highlight colours" custom colors={HIGHLIGHTS} value={markAttrs(state, "highlight")?.color} onPick={(c) => editor.setColor("highlight", c)} />
      <h5>Text</h5><Swatches label="Text colours" custom colors={TEXT_COLORS} value={markAttrs(state, "textStyle")?.color} onPick={(c) => editor.setColor("textStyle", c)} />
      <button type="button" className="link" onClick={() => { editor.setColor("highlight", null); editor.setColor("textStyle", null); }}>Remove colours</button>
    </div>
  );
}

const GRADIENTS = ["#ff7a59,#c2366b", "#2f9bd8,#5b6cf0", "#2fae8c,#4f7d33", "#9b6cf0,#e0558f", "#e0a42e,#d2553c", "#5b6cf0,#2fae8c"];
function EffectsPopover({ editor, look }) {
  const colors = { accent: look.accent, text: look.textColor, page: look.pageColor };
  const a = markAttrs(editor.state, "effect");
  const set = (attrs) => editor.exec(setMark("effect", attrs));
  const own = a ? Object.fromEntries(Object.entries(a).filter(([, v]) => v != null)) : null;
  return (
    <div className="pop effects">
      <h5>Text effects</h5>
      <div className="effect-grid" style={{ background: look.pageColor, color: look.textColor }}>{TEXT_EFFECTS.map((e) => <button key={e.kind} type="button" className={cx(a?.kind === e.kind && "on")} onClick={() => set(a?.kind === e.kind ? null : { kind: e.kind })}><span style={effectCss({ kind: e.kind }, colors)}>{e.name}</span></button>)}</div>
      {a?.kind === "gradient" && <div className="gradient-row">{GRADIENTS.map((g) => <button key={g} type="button" aria-label={`Gradient ${g}`} className={cx("swatch", a.stops === g && "on")} style={{ background: `linear-gradient(135deg, ${g})` }} onClick={() => set({ ...own, stops: g, at: undefined })} />)}<label>Angle<input type="range" min="0" max="360" step="15" value={a.angle ?? 0} onChange={(e) => set({ ...own, angle: Number(e.currentTarget.value) })} /></label></div>}
      {a?.kind === "spectrum" && (
        <div className="gradient-row">{spectrumPalettes.map((p) => <button key={p.id} type="button" title={p.name} aria-label={p.name} className={cx("swatch", (a.palette ?? "aurora") === p.id && "on")} style={{ background: `linear-gradient(90deg, ${p.colors.join(",")})` }} onClick={() => set({ ...own, palette: p.id })} />)}
          <select aria-label="Speed" value={a.speed ?? "slow"} onChange={(e) => set({ ...own, speed: e.currentTarget.value })}>{Object.keys(SPECTRUM_SPEEDS).map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}</select></div>
      )}
      {a && !["gradient", "spectrum"].includes(a.kind) && <Swatches label="Effect colour" custom colors={[...TEXT_COLORS, "#2fae8c", "#e0a42e"]} value={a.color} onPick={(c) => set({ ...own, color: c })} />}
      {["glow", "shadow", "outline", "lift", "emboss"].includes(a?.kind) && <label className="range">Strength<input type="range" min="0" max="1" step="0.1" value={a.intensity ?? 0.6} onChange={(e) => set({ ...own, intensity: Number(e.currentTarget.value) })} /></label>}
      {a && <button type="button" className="link" onClick={() => set(null)}>Remove effect</button>}
    </div>
  );
}

export function SelectionToolbar({ editor, look }) {
  useStore((s) => s.editorTick);
  const linking = useStore((s) => s.linkEditor);
  const [pop, setPop] = useState(null), [pressed, setPressed] = useState(false), [, setFocused] = useState(true);
  const { view, state } = editor, { selection } = state;
  const shown = linking || (!selection.node && !(selection instanceof BlockSelection) && !selection.empty && !pressed && !selection.$from.parent.type.spec.code && state.doc.textBetween(selection.from, selection.to, " ").trim() && (view.hasFocus() || pop));
  const rect = shown ? selectionRect(view) : null;
  const [ref, style] = useFloating(rect, { side: "top", gap: 10 });
  const close = () => { setState({ linkEditor: false }); setPop(null); };
  useOutside(ref, close, !!(linking || pop));
  useEffect(() => { // wait until the mouse is released before showing
    const down = (e) => { if (view.dom.contains(e.target)) setPressed(true); }, up = () => setPressed(false);
    const focus = (e) => setFocused(e.type === "focus"); // the browser moves focus after the change that drew us
    addEventListener("mousedown", down); addEventListener("mouseup", up);
    for (const t of ["focus", "blur"]) view.dom.addEventListener(t, focus);
    return () => { removeEventListener("mousedown", down); removeEventListener("mouseup", up); for (const t of ["focus", "blur"]) view.dom.removeEventListener(t, focus); };
  }, [view]);
  useEffect(() => { if (!shown) setPop(null); }, [!!shown]);
  if (!shown || (selection.empty && !linking)) return null;
  const mark = (type, icon, label) => <button type="button" title={label} aria-label={label} aria-pressed={markActive(state, type)} className={cx(markActive(state, type) && "on")} onClick={runCommand(`mark.${type}`)}><Icon name={icon} size={16} /></button>;
  const popButton = (name, icon, label) => <button type="button" title={label} aria-label={label} aria-expanded={pop === name} className={cx(pop === name && "on")} onClick={() => setPop(pop === name ? null : name)}><Icon name={icon} size={16} />{name === "colors" && <Icon name="chevronDown" size={11} />}</button>;
  return (
    <div ref={ref} className="sel-toolbar" style={style} role="toolbar" aria-label="Format selection" onMouseDown={(e) => { if (!e.target.closest("input,select")) e.preventDefault(); }}>
      {linking ? <LinkForm editor={editor} close={close} /> : (
        <div className="bar">
          {mark("bold", "bold", "Bold (Ctrl+B)")}{mark("italic", "italic", "Italic (Ctrl+I)")}{mark("underline", "underline", "Underline (Ctrl+U)")}{mark("strike", "strike", "Strikethrough (Ctrl+Shift+X)")}<i />
          {mark("link", "link", "Link (Ctrl+K)")}{mark("code", "code", "Inline code (Ctrl+E)")}<i />{popButton("colors", "highlighter", "Colours")}{popButton("effects", "effects", "Text effects")}<i />
          <button type="button" title="Clear formatting" aria-label="Clear formatting" onClick={() => editor.exec(clearFormatting)}><Icon name="eraser" size={16} /></button>
          <button type="button" title="Turn into" aria-label="Turn into" onClick={(e) => openMenu(e.currentTarget, turnInto())}><Icon name="more" size={16} /></button>
        </div>
      )}
      {pop === "colors" && <ColorsPopover editor={editor} />}{pop === "effects" && <EffectsPopover editor={editor} look={look} />}
    </div>
  );
}

/* ---------- Menus while typing ---------- */

function suggestions(kind, query, docId) {
  const { library } = getState(), editor = editorNow();
  if (kind === "slash") return slashCommands(query).map((c) => ({ key: c.id, label: c.title, icon: c.icon, hint: keyLabel(c.key), run: () => { editor.completeSuggestion(); c.run(editor); } }));
  if (kind === "date") {
    const today = todayKey();
    return dateSuggestions(query, today, library.settings.weekStart).map((d) => ({ key: d, label: dayLabel(d, today), icon: "calendar", hint: chipLabel(d, today), run: () => editor.insertLinked("date", { date: d }, chipLabel(d, today)) }));
  }
  const docs = liveDocs(library).filter((m) => m.id !== docId && (!query || includesFolded(titleOf(m), query))).sort((a, b) => b.viewedAt - a.viewedAt).slice(0, 8);
  const insert = (id, title) => editor.insertLinked("docLink", { docId: id }, title);
  const create = query.trim() && !docs.some((m) => m.title.toLowerCase() === query.trim().toLowerCase());
  return [...docs.map((m) => ({ key: m.id, label: titleOf(m), icon: "doc", run: () => insert(m.id, titleOf(m)) })), ...(create ? [{ key: "new", label: `Create “${query.trim()}”`, icon: "plus", run: () => { const id = createDoc({ title: query.trim(), open: false }); if (id) insert(id, query.trim()); } }] : [])];
}

export function SuggestMenu({ docId }) {
  const suggest = useStore((s) => s.suggest);
  const [index, setIndex] = useState(0);
  const items = suggest ? suggestions(suggest.kind, suggest.query, docId) : [];
  const [ref, style] = useFloating(items.length ? suggest.rect : null);
  useEffect(() => setIndex(0), [suggest?.kind, suggest?.query]);
  useLayoutEffect(() => {
    suggestKeys.handle = (e) => {
      if (!items.length) return false;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { setIndex((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length); return true; }
      if (e.key === "Enter" || e.key === "Tab") { items[Math.min(index, items.length - 1)].run(); return true; }
      return false;
    };
    return () => { suggestKeys.handle = null; };
  });
  useLayoutEffect(() => { ref.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" }); }, [index]);
  if (!items.length) return null;
  return (
    <div ref={ref} className="menu suggest" style={style} role="listbox" onMouseDown={(e) => e.preventDefault()}>
      {items.map((it, i) => <button key={it.key} type="button" role="option" aria-selected={i === index} className={cx(i === index && "on")} onMouseMove={() => i !== index && setIndex(i)} onClick={it.run}><Icon name={it.icon} size={15} /><span>{it.label}</span>{it.hint && <kbd>{it.hint}</kbd>}</button>)}
    </div>
  );
}

/** Reads a date typed into a small field, as after "@". */
export const readDate = (text) => parseDate(text, todayKey(), getState().library.settings.weekStart);

/* ---------- Tables ---------- */

const TABLE_ACTIONS = [["rowBelow", "Add row"], ["colRight", "Add column"], ["deleteRow", "Delete row"], ["deleteCol", "Delete column"], ["deleteTable", "Delete table"]];
const TABLE_MORE = [["rowAbove", "Add Row Above", "up"], ["colLeft", "Add Column Before", "back"], "-", ["rowUp", "Move Row Up", "up"], ["rowDown", "Move Row Down", "down"], ["colPrev", "Move Column Left", "back"], ["colNext", "Move Column Right", "forward"]];
export function TableBar({ editor }) {
  useStore((s) => s.editorTick);
  const t = tableAt(editor.state.selection);
  const dom = t && editor.view.nodeDOM(t.pos);
  const r = dom instanceof Element ? dom.getBoundingClientRect() : null;
  const [ref, style] = useFloating(r && { left: r.left, right: r.right, top: r.top, bottom: r.bottom }, { side: "bottom", gap: 4 });
  if (!t || !r || !editor.view.hasFocus()) return null;
  const more = TABLE_MORE.map((x) => (x === "-" ? x : { label: x[1], icon: x[2], disabled: !tableEdit(x[0])(editor.state), run: () => { editor.exec(tableEdit(x[0])); editor.focus(); } }));
  return <div ref={ref} className="table-bar" style={style} onMouseDown={(e) => e.preventDefault()}>{TABLE_ACTIONS.map(([id, label]) => <button key={id} type="button" onClick={() => editor.exec(tableEdit(id))}>{label}</button>)}<button type="button" title="More table actions" aria-label="More table actions" onClick={(e) => openMenu(e.currentTarget, more)}><Icon name="more" size={14} /></button></div>;
}

/** Actions for whole selected blocks (Esc, then Shift+arrows). */
export function BlockBar({ editor }) {
  useStore((s) => s.editorTick);
  const menu = useStore((s) => s.menu), { selection } = editor.state, on = selection instanceof BlockSelection && !menu;
  const first = on && editor.view.nodeDOM(selection.from)?.getBoundingClientRect?.(), last = on && editor.view.nodeDOM(selection.$to.posAtIndex(selection.$to.index() - 1))?.getBoundingClientRect?.();
  const [ref, style] = useFloating(first && last ? { left: first.left, right: first.right, top: first.top, bottom: last.bottom } : null, { side: "bottom", gap: 6 });
  if (!first || !last || !editor.view.hasFocus()) return null;
  return <div ref={ref} className="table-bar block-bar" style={style} role="toolbar" aria-label="Selected blocks" onMouseDown={(e) => e.preventDefault()}><small>{selection.count} block{selection.count === 1 ? "" : "s"}</small>{[["Turn into", (e) => openMenu(e.currentTarget, turnInto())], ["Duplicate", runCommand("block.duplicate")], ["Group into page", runCommand("block.group")], ["Delete", runCommand("block.delete")]].map(([label, run]) => <button key={label} type="button" onClick={run}>{label}</button>)}</div>;
}

/* ---------- Block handle ---------- */

function blockUnder(view, y) {
  const box = view.dom.getBoundingClientRect();
  if (y < box.top || y > box.bottom) return null;
  const at = view.posAtCoords({ left: box.left + box.width / 2, top: y });
  if (!at) return null;
  const $pos = view.state.doc.resolve(at.inside >= 0 ? at.inside + (isAtomAt(view, at.inside) ? 0 : 1) : at.pos);
  let depth = Math.min(1, $pos.depth);
  for (let d = $pos.depth; d > 0; d--) if (isItem($pos.node(d))) { depth = d; break; }
  const pos = depth ? $pos.before(depth) : $pos.pos;
  const dom = view.state.doc.nodeAt(pos) && view.nodeDOM(pos);
  return dom instanceof Element ? { pos, rect: dom.getBoundingClientRect(), left: box.left } : null;
}
const isAtomAt = (view, pos) => view.state.doc.nodeAt(pos)?.isAtom;

/** Where a dragged block lands: above or below the block at this height. */
function dropTarget(view, y) {
  const box = view.dom.getBoundingClientRect(), last = view.dom.lastElementChild?.getBoundingClientRect();
  const over = blockUnder(view, Math.max(box.top + 1, Math.min(y, (last?.bottom ?? box.bottom) - 1)));
  const node = over && view.state.doc.nodeAt(over.pos);
  if (!node) return null;
  const below = y > over.rect.top + over.rect.height / 2;
  return { pos: below ? over.pos + node.nodeSize : over.pos, line: { left: px(over.rect.left), top: px(below ? over.rect.bottom + 2 : over.rect.top - 4), width: px(over.rect.width) } };
}

/** Follows a block dragged by its handle; the editor's own drag rules go by text position, not height. */
function useBlockDrag(view) {
  const [target, setTarget] = useState(null), from = useRef(null);
  useEffect(() => {
    const scroller = view.dom.closest(".doc-scroll");
    const over = (e) => {
      if (from.current === null) return;
      e.preventDefault(); e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      setTarget(dropTarget(view, e.clientY));
    };
    const drop = (e) => {
      if (from.current === null) return;
      e.preventDefault(); e.stopPropagation();
      const to = dropTarget(view, e.clientY);
      if (to) dropBlock(from.current, to.pos)(view.state, view.dispatch);
      from.current = null; setTarget(null); view.focus();
    };
    scroller.addEventListener("dragover", over, true); scroller.addEventListener("drop", drop, true);
    return () => { scroller.removeEventListener("dragover", over, true); scroller.removeEventListener("drop", drop, true); };
  }, [view]);
  return { target, start: (pos) => { from.current = pos; }, stop: () => { from.current = null; setTarget(null); } };
}

export function BlockHandle({ editor }) {
  const [at, setAt] = useState(null);
  const { view } = editor, dragging = useBlockDrag(view);
  useEffect(() => {
    const scroller = view.dom.closest(".doc-scroll");
    const move = (e) => {
      if (e.buttons || e.target.closest?.(".block-handle")) return;
      const box = view.dom.getBoundingClientRect();
      setAt(e.clientX > box.left - 60 && e.clientX < box.right + 20 ? blockUnder(view, e.clientY) : null);
    };
    const hide = () => setAt(null);
    scroller.addEventListener("mousemove", move); scroller.addEventListener("scroll", hide); view.dom.addEventListener("keydown", hide);
    return () => { scroller.removeEventListener("mousemove", move); scroller.removeEventListener("scroll", hide); view.dom.removeEventListener("keydown", hide); };
  }, [view]);
  if (!at) return null;
  const select = () => {
    if (!view.state.doc.nodeAt(at.pos)) return false;
    const inside = unitRange(view.state.selection);
    if (!(at.pos >= inside.start && at.pos < inside.end && !view.state.selection.empty)) view.dispatch(view.state.tr.setSelection(new BlockSelection(view.state.doc, at.pos)));
    return true;
  };
  const drag = (e) => {
    if (!view.state.doc.nodeAt(at.pos)) { e.preventDefault(); return; }
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, at.pos)));
    e.dataTransfer.setData("text/html", view.serializeForClipboard(view.state.selection.content()).dom.innerHTML);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setDragImage(view.nodeDOM(at.pos), 0, 0);
    dragging.start(at.pos);
  };
  return <>{dragging.target && <div className="drop-line" style={dragging.target.line} />}<button type="button" className="block-handle" draggable aria-label="Block actions" title="Click for actions, drag to move" style={{ left: px(at.left - 30), top: px(at.rect.top + Math.min(4, at.rect.height / 2 - 11)) }} onClick={(e) => { if (select()) { view.focus(); openMenu(e.currentTarget, blockMenu()); } }} onDragStart={drag} onDragEnd={() => { dragging.stop(); setAt(null); }}><Icon name="grip" size={14} /></button></>;
}
