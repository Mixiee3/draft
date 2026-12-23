// The Aa panel: block styles, marks, lists, alignment, decorations and colours.
import { BLOCK_PRESETS } from "../../core/effectpresets.js";
import { BLOCK_EFFECTS } from "../../core/effects.js";
import { commandById, keyLabel } from "../../editor/commands.js";
import { currentBlock, setBlockAttrs } from "../../editor/transforms.js";
import { useStore } from "../store.js";
import { Icon } from "../icons.jsx";
import { cx, IconButton, Swatches } from "../widgets.jsx";
import { BLOCK_COLORS } from "../toolbar.jsx";
import { TextEffectEditor } from "./effect.jsx";

export const PanelHead = ({ title, close }) => <div className="panel-head"><h3>{title}</h3><IconButton icon="close" label="Close" onClick={close} /></div>;

const FONTS = [[null, "Document"], ["system", "Aa"], ["serif", "Ss"], ["mono", "00"], ["rounded", "Rr"]];
const ALIGNS = [["left", "alignLeft"], ["center", "alignCenter"], ["right", "alignRight"], ["justify", "alignJustify"]];
const CARD_PREVIEWS = [["standard", "Standard"], ["icon", "Icon"], ["gallery", "Gallery"]];
const CARD_SIZES = [["compact", "Compact"], ["medium", "Medium"], ["feature", "Feature"]];

const TINTLESS = "#5b6cf0";
/** How a preset looks, as a small chip. */
const chipOf = ({ decoration, tint }) => ({ background: `color-mix(in srgb, ${tint ?? TINTLESS} ${decoration === "glass" ? 35 : 60}%, transparent)`, ...(["accent", "glow"].includes(decoration) ? { boxShadow: `inset 0 0 0 1.5px ${tint ?? TINTLESS}` } : {}) });

export function FormatPanel({ editor, look, close }) {
  useStore((s) => s.editorTick);
  const still = useStore((s) => s.library.settings.reduceMotion);
  if (!editor) return null;
  const { state } = editor, { node } = currentBlock(state.selection);
  const attrs = node.attrs ?? {};
  const set = (patch) => editor.exec(setBlockAttrs(patch));
  const isPage = node.type.name === "pageCard";
  const button = (id, { text = true, className } = {}) => {
    const c = commandById(id), on = !!c.active?.(state);
    return <button key={id} type="button" aria-pressed={on} title={`${c.title}${c.key ? ` (${keyLabel(c.key)})` : ""}`} className={cx("tile", on && "on", className)} onClick={() => c.run(editor)}>{text ? c.title.replace(" Block", "") : <Icon name={c.icon} size={15} />}</button>;
  };
  const choice = (value, current, label, patch) => <button key={label} type="button" aria-pressed={current === value} className={cx("tile", current === value && "on")} onClick={() => set(patch)}>{label}</button>;
  return (
    <div onMouseDown={(e) => { if (!e.target.closest("input,select")) e.preventDefault(); }}>
      <PanelHead title="Format" close={close} />
      <TextEffectEditor editor={editor} look={look} still={still} />
      <h5>Titles</h5><div className="tiles three">{button("block.title", { className: "t1" })}{button("block.subtitle", { className: "t2" })}{button("block.heading", { className: "t3" })}</div>
      <h5>Content</h5><div className="tiles three">{button("block.strong", { className: "t3" })}{button("block.body")}{button("block.caption", { className: "small" })}{button("block.quote")}{button("block.callout")}{button("block.code")}</div>
      {node.isTextblock && node.type.name !== "codeBlock" && <><h5>Block font</h5><div className="tiles five">{FONTS.map(([f, l]) => choice(f, attrs.font ?? null, l === "Document" ? "Doc" : l, { font: f }))}</div></>}
      {isPage && attrs.presentation !== "page" && <><h5>Card</h5><div className="tiles three">{CARD_SIZES.map(([s, l]) => choice(s, attrs.size ?? "medium", l, { size: s }))}</div><div className="tiles three">{CARD_PREVIEWS.map(([p, l]) => choice(p, attrs.preview ?? "standard", l, { preview: p }))}</div></>}
      <h5>Groups</h5>
      {isPage ? <div className="tiles two">{choice("page", attrs.presentation, "Page", { presentation: "page" })}{choice(true, attrs.presentation !== "page", "Card", { presentation: "card" })}</div> : <div className="tiles two">{button("insert.page")}{button("insert.card")}</div>}
      <p className="panel-note">{isPage ? "Switches how this nested page is presented." : "Creates a nested page here and opens it. Ctrl+G turns the selected blocks into one."}</p>
      <div className="tiles five">{["bold", "italic", "underline", "strike", "code"].map((m) => button(`mark.${m}`, { text: false }))}</div>
      <div className="tiles four">{["task", "toggle", "bullet", "ordered"].map((l) => button(`list.${l}`, { text: false }))}</div>
      <div className="tiles six">{button("block.outdent", { text: false })}{button("block.indent", { text: false })}{ALIGNS.map(([a, icon]) => <button key={a} type="button" title={`Align ${a}`} aria-label={`Align ${a}`} aria-pressed={(attrs.textAlign ?? attrs.align ?? "left") === a} className={cx("tile", (attrs.textAlign ?? attrs.align ?? (node.type.name === "image" ? "center" : "left")) === a && "on")} onClick={() => set(node.type.name === "image" ? { align: a } : { textAlign: a === "left" ? null : a })}><Icon name={icon} size={15} /></button>)}</div>
      <h5>Decorations</h5><div className="tiles three">{BLOCK_EFFECTS.map((d) => <button key={d.kind} type="button" title={d.use} aria-pressed={attrs.decoration === d.kind} className={cx("tile", attrs.decoration === d.kind && "on")} onClick={() => set({ decoration: attrs.decoration === d.kind ? null : d.kind })}>{d.name}</button>)}</div>
      <h6>Presets</h6><div className="tiles two presets">{BLOCK_PRESETS.map((p) => { const on = attrs.decoration === p.decoration && (attrs.blockColor ?? null) === p.tint; return <button key={p.id} type="button" aria-pressed={on} aria-label={`${p.name}, ${p.group} block preset`} className={cx("tile preset", on && "on")} onClick={() => set({ decoration: p.decoration, blockColor: p.tint })}><i className="deco-chip" style={chipOf(p)} /><span>{p.name}</span></button>; })}</div>
      <h5>Block color</h5><Swatches label="Block colours" custom colors={BLOCK_COLORS} value={attrs.blockColor} onPick={(c) => set({ blockColor: c })} />
      <button type="button" className="link" onClick={() => set({ blockColor: null, decoration: null })}>Remove color and decoration</button>
      <p className="panel-note">For colored words, select text and use the highlighter in the floating bar. Ctrl+Shift+B reapplies the last color.</p>
    </div>
  );
}
