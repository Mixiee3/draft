// The brush panel: style, backdrop, colours, cover, separators and font of one document.
import { useState } from "preact/hooks";
import { contrast, readable } from "../../core/color.js";
import { newId, nowMs } from "../../core/ids.js";
import { addStop, colorStops, removeStop, softened, stopContrast, styleById, updateStop } from "../../core/styles.js";
import { sceneOrder, scenes } from "../../core/styles-data.js";
import { assetURL } from "../../editor/schema.js";
import { setState, useStore } from "../store.js";
import { attempt, prompt, toast } from "../actions/feedback.js";
import { setAppearance, setOverride } from "../actions/library.js";
import { setLibrary, setSettings } from "../actions/save.js";
import { Icon } from "../icons.jsx";
import { Backdrop, cx, IconButton, Segmented, StyleThumb, Swatches, Switch } from "../widgets.jsx";
import { PanelHead } from "./format.jsx";

const PAGE_COLORS = ["#fffdf8", "#ffffff", "#f7f3ea", "#f3f6fb", "#f4f8f1", "#fdf2f0", "#20223a", "#1c1d1f", "#2a2420"];
const INK_COLORS = ["#252521", "#1d1f22", "#13272e", "#2a1712", "#1f2a1b", "#3b3355", "#ebe8f6", "#f4f1ea", "#e6efe2"];
const SOLIDS = ["#e9e6df", "#d9dde3", "#cfe3e9", "#e6d9f2", "#f5d9cf", "#dcebd3", "#f6e7b8", "#2b2d3a", "#141518"];
const GRADIENTS = [["#ffd36e", "#ff8a5c"], ["#8fd3e6", "#5b6cf0"], ["#cfe7c4", "#4f8a44"], ["#f7c6d9", "#9d7bd8"], ["#e9e6df", "#b9b2a3"], ["#151a33", "#5b4b9a"]];
const ACCENTS = ["#5b6cf0", "#1f7f93", "#d2553c", "#4f8a44", "#e0752e", "#a0643a", "#c2366b", "#a99cff"];
const FONTS = [["system", "Aa"], ["serif", "Ss"], ["mono", "00"], ["rounded", "Rr"]];
const SEPARATORS = [["line", "Line", "minus"], ["dotted", "Dots", "more"], ["tape", "Tape", "tape"], ["wave", "Wave", "wave"]];
const RATIOS = [["original", null], ["16:9", 16 / 9], ["2:1", 2], ["3:1", 3], ["4:3", 4 / 3]];
const READABLE = 4.5, HARSH = 4.5;

function Row({ label, preview, open, onToggle, children }) {
  return <><button type="button" className="style-row" aria-expanded={open} onClick={onToggle}><span>{label}</span>{preview}</button>{open && <div className="style-pop">{children}</div>}</>;
}

function GradientEditor({ b, set }) {
  const stops = colorStops(b);
  return (
    <div className="gradient-editor">
      <div className="gradient-row">{GRADIENTS.map(([from, to]) => <button key={from} type="button" aria-label={`Gradient ${from} to ${to}`} className="swatch" style={{ background: `linear-gradient(135deg, ${from}, ${to})` }} onClick={() => set({ kind: "gradient", from, to, angle: b.angle ?? 135 })} />)}</div>
      {stops.map((s, i) => (
        <div key={i} className="stop"><input type="color" aria-label={`Colour ${i + 1}`} value={s.color} onChange={(e) => set(updateStop(b, i, { color: e.currentTarget.value }))} /><input type="range" aria-label={`Position ${i + 1}`} min="0" max="1" step="0.01" value={s.at} onChange={(e) => set(updateStop(b, i, { at: Number(e.currentTarget.value) }))} /><IconButton icon="close" label="Remove colour" disabled={stops.length <= 2} onClick={() => set(removeStop(b, i))} /></div>
      ))}
      <div className="inline"><button type="button" className="button small" onClick={() => set(addStop(b))}>Add Color</button>{stopContrast(b) > HARSH && <button type="button" className="button small" onClick={() => set(softened(b))}>Soften</button>}</div>
      <label className="inline"><span>Radial</span><Switch label="Radial" on={!!b.radial} onChange={(radial) => set({ ...b, radial })} /></label>
      {!b.radial && <label className="range">Angle<input type="range" min="0" max="360" step="5" value={b.angle ?? 135} onChange={(e) => set({ ...b, angle: Number(e.currentTarget.value) })} /></label>}
    </div>
  );
}

function BackdropPicker({ backdrop: b, set }) {
  const kind = b.kind === "field" ? "gradient" : b.kind;
  const [tab, setTab] = useState(kind);
  const upload = () => attempt("Could not add the image", async () => { const a = await window.draft.pickImage(); if (a) set({ kind: "image", image: `asset:${a.assetId}`, blur: false, effect: "immersive" }); });
  const shuffle = () => { const other = sceneOrder.filter((s) => s !== b.image); set({ ...b, kind: "image", image: other[Math.floor(Math.random() * other.length)] }); };
  return (
    <>
      <Segmented label="Backdrop kind" value={tab} options={[{ id: "none", label: "None" }, { id: "solid", label: "Solid" }, { id: "gradient", label: "Gradient" }, { id: "image", label: "Image" }]} onChange={(t) => { setTab(t); if (t === "none") set({ kind: "none" }); }} />
      {tab === "solid" && <Swatches custom label="Backdrop colours" colors={SOLIDS} value={b.color} onPick={(color) => set({ kind: "solid", color })} />}
      {tab === "gradient" && <GradientEditor b={kind === "gradient" ? b : { kind: "gradient", from: GRADIENTS[0][0], to: GRADIENTS[0][1], angle: 135 }} set={set} />}
      {tab === "image" && (
        <>
          <div className="scenes">{sceneOrder.map((id) => <button key={id} type="button" title={scenes[id].name} aria-label={scenes[id].name} className={cx(b.image === id && "on")} onClick={() => set({ kind: "image", image: id, blur: b.blur ?? false, effect: b.effect ?? "immersive" })}><Backdrop backdrop={SCENE_BACKDROPS[id]} /></button>)}</div>
          <div className="inline"><button type="button" className="button small" onClick={shuffle}><Icon name="shuffle" size={13} /> Shuffle</button><button type="button" className="button small" onClick={upload}><Icon name="upload" size={13} /> Upload…</button></div>
          {kind === "image" && <><label className="inline"><span>Blur</span><Switch label="Blur" on={!!b.blur} onChange={(blur) => set({ ...b, blur })} /></label><Segmented label="Effect" value={b.effect ?? "immersive"} options={[{ id: "immersive", label: "Immersive" }, { id: "faded", label: "Faded" }]} onChange={(effect) => set({ ...b, effect })} /></>}
        </>
      )}
    </>
  );
}
const SCENE_BACKDROPS = Object.fromEntries(sceneOrder.map((id) => [id, { kind: "image", image: id }])); // stable objects: thumbnails draw once

function CoverRow({ id, cover }) {
  const setCover = (next) => setAppearance(id, ({ cover: _old, ...a }) => (next ? { ...a, cover: next } : a));
  const add = () => attempt("Could not add the cover", async () => { const a = await window.draft.pickImage(); if (a) setCover({ assetId: a.assetId, focalY: 0.5 }); });
  const setRatio = async (name, ratio) => {
    if (!cover) return;
    const img = new Image();
    img.src = assetURL(cover.assetId);
    if (!(await img.decode().then(() => true, () => false))) { toast("The cover image could not be read."); return; }
    const aspect = img.naturalWidth / img.naturalHeight, target = ratio ?? aspect;
    const w = Math.min(1, target / aspect), h = Math.min(1, aspect / target), y = Math.min(1 - h, Math.max(0, cover.focalY - h / 2));
    setCover({ ...cover, ratio: name, crop: { x: (1 - w) / 2, y, w, h } });
  };
  const setFocus = (focalY) => setCover({ ...cover, focalY, ...(cover.crop ? { crop: { ...cover.crop, y: (1 - cover.crop.h) * focalY } } : {}) });
  if (!cover) return <div className="style-row static"><span>Cover Image</span><IconButton icon="plus" label="Add a cover image" onClick={add} /></div>;
  return (
    <>
      <div className="style-row static"><span>Cover Image</span><IconButton icon="replace" label="Replace" onClick={add} /><IconButton icon="trash" label="Remove cover" onClick={() => setCover(null)} /></div>
      <div className="tiles five">{RATIOS.map(([name, r]) => <button key={name} type="button" className={cx("tile small", (cover.ratio ?? "3:1") === name && "on")} onClick={() => setRatio(name, r)}>{name === "original" ? "Orig." : name}</button>)}</div>
      <label className="range">Position<input type="range" min="0" max="1" step="0.02" value={cover.focalY} onChange={(e) => setFocus(Number(e.currentTarget.value))} /></label>
    </>
  );
}

export function StylePanel({ id, doc, look, close }) {
  const lib = useStore((s) => s.library);
  const [open, setOpen] = useState(null);
  const { appearance } = doc, style = styleById(appearance.styleId, lib.userStyles);
  const set = (patch) => setOverride(id, patch);
  const row = (name) => ({ open: open === name, onToggle: () => setOpen(open === name ? null : name) });
  const changed = Object.keys(appearance.overrides ?? {}).length > 0;
  const low = contrast(look.textColor, look.pageColor) < READABLE;
  const save = async () => {
    const name = (await prompt({ title: "Save Style", text: "Use it in any document from All Styles.", placeholder: "Style name", action: "Save" }))?.trim();
    if (!name) return;
    const made = { id: newId("u_"), name, base: style.base ?? style.id, tokens: { ...style.tokens, ...appearance.overrides }, createdAt: nowMs() };
    setLibrary((l) => ({ ...l, userStyles: [...l.userStyles, made] }));
    setAppearance(id, (a) => ({ ...a, styleId: made.id, overrides: {} }));
    toast(`Saved style “${name}”`);
  };
  return (
    <>
      <PanelHead title="Style" close={close} />
      <StyleThumb big tokens={look} name={style.name} />
      <div className="tiles three"><button type="button" className="tile" onClick={() => setState({ overlay: { kind: "styles", docId: id } })}><Icon name="allDocs" size={13} /> All Styles</button><button type="button" className="tile" disabled={!changed} onClick={() => setAppearance(id, (a) => ({ ...a, overrides: {} }))}><Icon name="restore" size={13} /> Reset</button><button type="button" className="tile" onClick={save}><Icon name="download" size={13} /> Save</button></div>
      <h5>Color</h5>
      <Row label="Backdrop" preview={<span className="chip"><Backdrop backdrop={look.backdrop} /></span>} {...row("backdrop")}><BackdropPicker backdrop={look.backdrop} set={(backdrop) => set({ backdrop })} /></Row>
      <Row label="Document Color" preview={<span className="chip" style={{ background: look.pageColor }} />} {...row("page")}><Swatches custom label="Document colours" colors={PAGE_COLORS} value={look.pageColor} onPick={(pageColor) => set({ pageColor })} /></Row>
      <Row label="Text Color" preview={<span className="chip" style={{ background: look.textColor }} />} {...row("text")}><Swatches custom label="Text colours" colors={INK_COLORS} value={look.textColor} onPick={(textColor) => set({ textColor })} /></Row>
      <Row label="Accent Color" preview={<span className="chip" style={{ background: look.accent }} />} {...row("accent")}><Swatches custom label="Accent colours" colors={ACCENTS} value={look.accent} onPick={(accent) => set({ accent })} /></Row>
      {low && <div className="warn"><span>Text is hard to read on this color.</span><button type="button" className="button small" onClick={() => set({ textColor: readable(look.textColor, look.pageColor) })}>Fix</button></div>}
      <h5>Cover</h5><CoverRow id={id} cover={appearance.cover} />
      <h5>Separator style</h5><div className="tiles four">{SEPARATORS.map(([s, l, icon]) => <button key={s} type="button" aria-pressed={look.separator === s} className={cx("tile small", look.separator === s && "on")} onClick={() => set({ separator: s })}><Icon name={icon} size={13} /> {l}</button>)}</div>
      <h5>Font</h5><div className="tiles four">{FONTS.map(([f, l]) => <button key={f} type="button" title={f} aria-pressed={look.font === f} className={cx("tile", `font-${f}`, look.font === f && "on")} onClick={() => set({ font: f })}>{l}</button>)}</div>
      <h5>Advanced</h5>
      <label className="inline"><span>Tint the app with document styles</span><Switch label="Tint the app with document styles" on={lib.settings.useDocStyleForApp} onChange={(on) => setSettings({ useDocStyleForApp: on })} /></label>
      {lib.settings.defaultStyleId !== style.id && <button type="button" className="link" onClick={() => { setSettings({ defaultStyleId: style.id }); toast(`New documents use “${style.name}”`); }}>Use “{style.name}” for new documents</button>}
    </>
  );
}
