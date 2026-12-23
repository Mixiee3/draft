// The brush panel: style, backdrop, colours, cover, separators and font of one document.
import { useState } from "preact/hooks";
import { contrast, readable } from "../../core/color.js";
import { newId, nowMs } from "../../core/ids.js";
import { styleById } from "../../core/styles.js";
import { setState, useStore } from "../store.js";
import { attempt, prompt, toast } from "../actions/feedback.js";
import { cropCover, setAppearance, setCover, setOverride } from "../actions/library.js";
import { setLibrary, setSettings } from "../actions/save.js";
import { Icon } from "../icons.jsx";
import { Backdrop, cx, IconButton, StyleThumb, Swatches, Switch } from "../widgets.jsx";
import { BackdropPicker } from "./backdrop.jsx";
import { PanelHead } from "./format.jsx";

const PAGE_COLORS = ["#fffdf8", "#ffffff", "#f7f3ea", "#f3f6fb", "#f4f8f1", "#fdf2f0", "#20223a", "#1c1d1f", "#2a2420"];
const INK_COLORS = ["#252521", "#1d1f22", "#13272e", "#2a1712", "#1f2a1b", "#3b3355", "#ebe8f6", "#f4f1ea", "#e6efe2"];
const ACCENTS = ["#5b6cf0", "#1f7f93", "#d2553c", "#4f8a44", "#e0752e", "#a0643a", "#c2366b", "#a99cff"];
const FONTS = [["system", "Aa", "System"], ["serif", "Ss", "Serif"], ["mono", "00", "Mono"], ["rounded", "Rr", "Rounded"]];
const SEPARATORS = [["line", "Line", "minus"], ["dotted", "Dots", "more"], ["tape", "Tape", "tape"], ["wave", "Wave", "wave"]];
const READABLE = 4.5;

function Row({ label, preview, open, onToggle, children }) {
  return <><button type="button" className="style-row" aria-expanded={open} onClick={onToggle}><span>{label}</span>{preview}</button>{open && <div className="style-pop">{children}</div>}</>;
}

function CoverRow({ id, cover }) {
  const add = () => attempt("Could not add the cover", async () => { const a = await window.draft.pickImage(); if (a) setCover(id, { assetId: a.assetId, focalY: 0.5 }); });
  return (
    <div className="style-row static"><span>Cover Image</span>
      {cover && <><button type="button" className="button small" onClick={() => cropCover(id)}>Crop…</button><button type="button" className="button small" onClick={() => setCover(id, null)}>Remove</button></>}
      <IconButton icon={cover ? "replace" : "plus"} label={cover ? "Replace cover image" : "Add cover image"} onClick={add} /></div>
  );
}

export function StylePanel({ id, doc, look, close }) {
  const lib = useStore((s) => s.library);
  const [open, setOpen] = useState(null);
  const { appearance } = doc, style = styleById(appearance.styleId, lib.userStyles);
  const set = (patch) => setOverride(id, patch);
  const row = (name) => ({ open: open === name, onToggle: () => setOpen(open === name ? null : name) });
  const changed = Object.keys(appearance.overrides ?? {}).length > 0;
  const ratio = contrast(look.textColor, look.pageColor), fixed = readable(look.textColor, look.pageColor), better = contrast(fixed, look.pageColor).toFixed(1);
  const save = async () => {
    const name = (await prompt({ title: "Save Style", text: "Saves the backdrop, colors, font and separator so you can use them in other documents.", value: `${style.name} ${changed ? "tailored" : "copy"}`, placeholder: "Style name", action: "Save" }))?.trim();
    if (!name) return;
    const made = { id: newId("u_"), name, base: style.base ?? style.id, tokens: { ...style.tokens, ...appearance.overrides }, createdAt: nowMs() };
    setLibrary((l) => ({ ...l, userStyles: [...l.userStyles, made] }));
    setAppearance(id, (a) => ({ ...a, styleId: made.id, overrides: {} }));
    toast(`Saved style “${name}”`);
  };
  return (
    <>
      <PanelHead title="Style" close={close} />
      <StyleThumb big tokens={look} name={changed ? `${style.name} · tailored` : style.name} />
      <div className="tiles three"><button type="button" className="tile" onClick={() => setState({ overlay: { kind: "styles", docId: id } })}><Icon name="allDocs" size={13} /> All Styles</button><button type="button" className="tile" disabled={!changed} onClick={() => setAppearance(id, (a) => ({ ...a, overrides: {} }))}><Icon name="restore" size={13} /> Reset</button><button type="button" className="tile" onClick={save}><Icon name="download" size={13} /> Save</button></div>
      <h5>Color</h5>
      <Row label="Backdrop" preview={<span className="chip"><Backdrop backdrop={look.backdrop} /></span>} {...row("backdrop")}><BackdropPicker backdrop={look.backdrop} set={(backdrop) => set({ backdrop })} reset={appearance.overrides?.backdrop ? () => set({ backdrop: null }) : null} /></Row>
      <Row label="Document Color" preview={<span className="chip" style={{ background: look.pageColor }} />} {...row("page")}><Swatches custom label="Document colours" colors={PAGE_COLORS} value={look.pageColor} onPick={(pageColor) => set({ pageColor })} /></Row>
      <Row label="Text Color" preview={<span className="chip" style={{ background: look.textColor }} />} {...row("text")}><Swatches custom label="Text colours" colors={INK_COLORS} value={look.textColor} onPick={(textColor) => set({ textColor })} /></Row>
      <Row label="Accent Color" preview={<span className="chip" style={{ background: look.accent }} />} {...row("accent")}><Swatches custom label="Accent colours" colors={ACCENTS} value={look.accent} onPick={(accent) => set({ accent })} /></Row>
      {ratio < READABLE && <div className="warn"><span>Low contrast ({ratio.toFixed(1)}:1). Text may be hard to read. Adjusting keeps the hue and darkens or lightens the text to {better}:1.</span><button type="button" className="button small" onClick={() => set({ textColor: fixed })}>Adjust text color ({ratio.toFixed(1)}:1 → {better}:1)</button></div>}
      <h5>Cover</h5><CoverRow id={id} cover={appearance.cover} />
      <h5>Separator style</h5><div className="tiles four">{SEPARATORS.map(([s, l, icon]) => <button key={s} type="button" aria-pressed={look.separator === s} className={cx("tile small", look.separator === s && "on")} onClick={() => set({ separator: s })}><Icon name={icon} size={13} /> {l}</button>)}</div>
      <h5>Font</h5><div className="tiles four">{FONTS.map(([f, l, name]) => <button key={f} type="button" title={name} aria-label={name} aria-pressed={look.font === f} className={cx("tile", `font-${f}`, look.font === f && "on")} onClick={() => set({ font: f })}>{l}</button>)}</div>
      <h5>Advanced</h5>
      <label className="inline"><span>Tint the app with document styles</span><Switch label="Tint the app with document styles" on={lib.settings.useDocStyleForApp} onChange={(on) => setSettings({ useDocStyleForApp: on })} /></label>
      <button type="button" className="link" disabled={lib.settings.defaultStyleId === style.id} onClick={() => { setSettings({ defaultStyleId: style.id }); toast(`New documents use “${style.name}”`); }}>{lib.settings.defaultStyleId === style.id ? "Default style for new documents ✓" : `Use “${style.name}” for new documents`}</button>
    </>
  );
}
