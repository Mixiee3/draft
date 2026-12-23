// The backdrop picker: none, a colour, a gradient with its own stops, a scene, or a picture from this computer or the web.
import { useEffect, useRef, useState } from "preact/hooks";
import { imageTip } from "../../core/online.js";
import { sceneOrder, scenes } from "../../core/styles-data.js";
import { addStop, colorStops, MAX_STOPS, moveStop, removeStop, softened, stopContrast, updateStop } from "../../core/styles.js";
import { attempt, confirm } from "../actions/feedback.js";
import { showSettings } from "../views/settings-parts.jsx";
import { Icon } from "../icons.jsx";
import { useSettings } from "../store.js";
import { Backdrop, ColorField, cx, IconButton, percent, Segmented, Slider, Swatches, Switch } from "../widgets.jsx";

const api = window.draft;
const SOLIDS = ["#e9e6df", "#d9dde3", "#cfe3e9", "#e6d9f2", "#f5d9cf", "#dcebd3", "#f6e7b8", "#2b2d3a", "#141518"];
const GRADIENTS = [["#ffd36e", "#ff8a5c"], ["#8fd3e6", "#5b6cf0"], ["#cfe7c4", "#4f8a44"], ["#f7c6d9", "#9d7bd8"], ["#e9e6df", "#b9b2a3"], ["#151a33", "#5b4b9a"]];
const KINDS = [{ id: "none", label: "None" }, { id: "solid", label: "Solid" }, { id: "gradient", label: "Gradient" }, { id: "image", label: "Image" }];
const EFFECTS = [{ id: "immersive", label: "Immersive" }, { id: "faded", label: "Faded" }];
const HARSH = 4.5, DEFAULT_ANGLE = 135, JPEG_QUALITY = 0.88;
const SCENES = Object.fromEntries(sceneOrder.map((id) => [id, { kind: "image", image: id }])); // stable objects: thumbnails draw once
const isGradient = (b) => b.kind === "gradient" || b.kind === "field";

function Stop({ b, i, stops, set }) {
  const s = stops[i], name = `color ${i + 1}`;
  return (
    <div className="stop">
      <div className="inline"><ColorField label={`Color ${i + 1} of ${stops.length}`} value={s.color} onInput={(color) => set(updateStop(b, i, { color }))} /><span>Color {i + 1}</span>
        <IconButton icon="chevronUp" label={`Move ${name} earlier`} disabled={i === 0} onClick={() => set(moveStop(b, i, -1))} /><IconButton icon="chevronDown" label={`Move ${name} later`} disabled={i === stops.length - 1} onClick={() => set(moveStop(b, i, 1))} />
        <IconButton icon="minusCircle" label={`Remove ${name}`} disabled={stops.length <= 2} onClick={() => set(removeStop(b, i))} /></div>
      <Slider title="Position" label={`Color ${i + 1} position`} step={0.01} value={s.at} shown={percent(s.at)} onInput={(at) => set(updateStop(b, i, { at }))} />
      <Slider title="Opacity" label={`Color ${i + 1} opacity`} value={s.opacity ?? 1} shown={percent(s.opacity ?? 1)} onInput={(opacity) => set(updateStop(b, i, { opacity }))} />
    </div>
  );
}

function GradientEditor({ b, set, reset }) {
  const stops = colorStops(b), harsh = stopContrast(b);
  const { radial: _radial, ...linear } = b;
  return (
    <div className="gradient-editor">
      <div className="gradient-preview" aria-label={`Gradient preview, ${stops.length} colors`}><Backdrop backdrop={b} /></div>
      <Segmented label="Gradient type" value={b.radial ? "radial" : "linear"} options={[{ id: "linear", label: "Linear" }, { id: "radial", label: "Radial" }]} onChange={(t) => set(t === "radial" ? { ...b, radial: true } : linear)} />
      {b.radial ? <>
        <Slider label="Focus across" value={b.focusX ?? 0.5} shown={percent(b.focusX ?? 0.5)} onInput={(focusX) => set({ ...b, focusX })} />
        <Slider label="Focus down" value={b.focusY ?? 0.5} shown={percent(b.focusY ?? 0.5)} onInput={(focusY) => set({ ...b, focusY })} />
      </> : <Slider label="Angle" max={360} step={5} value={b.angle ?? DEFAULT_ANGLE} shown={`${Math.round(b.angle ?? DEFAULT_ANGLE)}°`} onInput={(angle) => set({ ...b, angle })} />}
      <h6>Colors</h6>
      {stops.map((_, i) => <Stop key={i} b={b} i={i} stops={stops} set={set} />)}
      <div className="tiles two"><button type="button" className="tile" disabled={stops.length >= MAX_STOPS} onClick={() => set(addStop(b))}><Icon name="plus" size={13} /> Add Color</button><button type="button" className="tile" title="Back to the style's own backdrop" disabled={!reset} onClick={reset ?? undefined}><Icon name="restore" size={13} /> Reset</button></div>
      {harsh > HARSH && <div className="warn"><span>Strong contrast across the backdrop ({harsh.toFixed(1)}:1). Toolbar buttons can be hard to see on part of it.</span><button type="button" className="button small" onClick={() => set(softened(b))}>Use Calmer Colors</button></div>}
    </div>
  );
}

/* ---------- Pictures from the web ---------- */

let agreed = false; // asked once in each session

/** Any picture the page can show, as a JPEG for the vault. */
async function toJpeg(data) {
  const bitmap = await createImageBitmap(new Blob([data]));
  const canvas = Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height });
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", JPEG_QUALITY));
  return new Uint8Array(await blob.arrayBuffer());
}

function WebThumb({ image, onPick }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let url = null, live = true;
    api.webImage(image.thumbnail).then((data) => { if (live) setSrc(url = URL.createObjectURL(new Blob([data]))); }).catch((e) => console.warn("No preview of an image:", e.message));
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [image.id]);
  return <button type="button" title={imageTip(image)} aria-label={`Image ${image.title ?? ""}`} onClick={onPick}>{src && <img src={src} alt="" />}</button>;
}

function OnlineImages({ choose }) {
  const on = useSettings().onlineImageSearch, [query, setQuery] = useState(""), [found, setFound] = useState([]), [status, setStatus] = useState("");
  const run = useRef(0);
  if (!on) return <><h6>Online (Openverse)</h6><p className="panel-note">Off. Turn on in Settings → Advanced → Online to search openly licensed images.</p><button type="button" className="button small" onClick={() => showSettings("advanced")}>Open Settings</button></>;
  const search = async (e) => {
    e.preventDefault();
    const words = query.trim(), mine = ++run.current;
    if (!words) return;
    agreed ||= !!(await confirm({ title: "Search online?", text: `Draft will send “${words}” to api.openverse.org and load image previews from it. Nothing else is sent.`, action: "Search Openverse" }));
    if (!agreed) return;
    setStatus("Searching…");
    const [images, said] = await api.searchImages(words).then((l) => [l, l.length ? "Openly licensed images from Openverse." : "No images found."], (err) => [[], err.message.replace(/^.*?Error: /, "")]);
    if (mine === run.current) { setFound(images); setStatus(said); }
  };
  const pick = async (image) => {
    setStatus("Downloading…");
    try { choose(await api.putAsset(await toJpeg(await api.webImage(image.url)), "jpg")); setStatus(""); } catch (e) { console.warn("Image not downloaded:", e.message); setStatus("Could not download that image."); }
  };
  return (
    <>
      <h6>Online (Openverse)</h6>
      <form className="inline" onSubmit={search}><input className="text-input" value={query} placeholder="Search images" aria-label="Search online images" onInput={(e) => setQuery(e.currentTarget.value)} /><button type="submit" className="button small" disabled={!query.trim()}>Search</button></form>
      {status && <p className="panel-note" role="status">{status}</p>}
      {found.length > 0 && <div className="scenes web">{found.map((i) => <WebThumb key={i.id} image={i} onPick={() => pick(i)} />)}</div>}
    </>
  );
}

/* ---------- The picker ---------- */

function Pictures({ b, set }) {
  const picture = (image) => set({ kind: "image", image, blur: b.blur ?? false, effect: b.effect ?? "immersive" });
  const upload = () => attempt("Could not add the image", async () => { const a = await api.pickImage(); if (a) picture(`asset:${a.assetId}`); });
  const shuffle = () => { const other = sceneOrder.filter((s) => s !== b.image); picture(other[Math.floor(Math.random() * other.length)]); };
  return (
    <>
      <h6>Library · {sceneOrder.length} original scenes, offline</h6>
      <div className="scenes">{sceneOrder.map((id) => <button key={id} type="button" title={scenes[id].name} aria-label={`Backdrop ${scenes[id].name}`} className={cx(b.image === id && "on")} onClick={() => picture(id)}><Backdrop backdrop={SCENES[id]} /></button>)}</div>
      <div className="tiles two"><button type="button" className="tile" onClick={shuffle}><Icon name="shuffle" size={13} /> Shuffle</button><button type="button" className="tile" onClick={upload}><Icon name="upload" size={13} /> Upload</button></div>
      <OnlineImages choose={(id) => picture(`asset:${id}`)} />
    </>
  );
}

/** `reset` puts the style's own backdrop back; null when it is shown already. */
export function BackdropPicker({ backdrop: b, set, reset }) {
  const [tab, setTab] = useState(b.kind === "field" ? "gradient" : b.kind);
  return (
    <>
      <Segmented label="Backdrop kind" value={tab} options={KINDS} onChange={setTab} />
      {tab === "none" && <button type="button" className="button small" onClick={() => set({ kind: "none" })}>Use no backdrop</button>}
      {tab === "solid" && <Swatches custom label="Backdrop colours" colors={SOLIDS} value={b.color} onPick={(color) => set({ kind: "solid", color })} />}
      {tab === "gradient" && <>{isGradient(b) && <GradientEditor b={b} set={set} reset={reset} />}<div className="gradient-row">{GRADIENTS.map(([from, to]) => <button key={from} type="button" aria-label={`Gradient ${from} to ${to}`} className="swatch" style={{ background: `linear-gradient(135deg, ${from}, ${to})` }} onClick={() => set({ kind: "gradient", from, to, angle: DEFAULT_ANGLE })} />)}</div></>}
      {tab === "image" && <Pictures b={b} set={set} />}
      {b.kind !== "none" && <><h6>Effects</h6><label className="inline"><span>Blur</span><Switch label="Blur" on={!!b.blur} onChange={(blur) => set({ ...b, blur })} /></label><Segmented label="Effect" value={b.effect ?? "immersive"} options={EFFECTS} onChange={(effect) => set({ ...b, effect })} /></>}
    </>
  );
}
