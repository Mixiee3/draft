// The drawing sheet: pen, marker, highlighter and eraser. Done stores the vectors and a picture of them.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { drawSketch, erase, roundedStroke, sketchOf, SKETCH_INK, SKETCH_SIZE, withPoint } from "../core/sketch.js";
import { styleForDisplay } from "../core/styles.js";
import { getState, setState } from "./store.js";
import { attempt, confirm } from "./actions/feedback.js";
import { activeView } from "./actions/tabs.js";
import { Icon } from "./icons.jsx";
import { cx, IconButton } from "./widgets.jsx";

const TOOLS = [["pen", "pen", "Pen"], ["marker", "brush", "Marker"], ["highlighter", "highlighter", "Highlighter"], ["eraser", "eraser", "Eraser"]];
const COLORS = ["ink", "#e5484d", "#3e63dd", "#30a46c", "#f5a524", "#8e4ec6"];
const PICTURE_SCALE = 2, MOUSE_PRESSURE = 0.5;

function pictureOf(sketch) {
  const canvas = Object.assign(document.createElement("canvas"), { width: sketch.w * PICTURE_SCALE, height: sketch.h * PICTURE_SCALE });
  drawSketch(canvas.getContext("2d"), sketch, PICTURE_SCALE, SKETCH_INK);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("The picture could not be made."))), "image/png"));
}
function pageLook() {
  const { library, docs, dark } = getState(), doc = docs[activeView(library).docId];
  return styleForDisplay(doc.appearance, { dark: dark && library.settings.paperFollowsAppearance, userStyles: library.userStyles });
}

/** Strokes with undo and redo; every pen stroke or eraser drag is one step. */
function useStrokes(initial) {
  const [state, setAll] = useState({ now: initial, past: [], next: [] });
  return {
    strokes: state.now, canUndo: state.past.length > 0, canRedo: state.next.length > 0,
    commit: (now) => setAll((s) => (now === s.now ? s : { now, past: [...s.past, s.now], next: [] })),
    undo: () => setAll((s) => (s.past.length ? { now: s.past.at(-1), past: s.past.slice(0, -1), next: [s.now, ...s.next] } : s)),
    redo: () => setAll((s) => (s.next.length ? { now: s.next[0], past: [...s.past, s.now], next: s.next.slice(1) } : s)),
  };
}

function Canvas({ size, strokes, pen, ink, page, commit }) {
  const ref = useRef(null), live = useRef(null); // { points } while drawing, { strokes } while erasing
  const paint = () => {
    const canvas = ref.current, scale = canvas.width / size.w, ctx = canvas.getContext("2d"), l = live.current;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawSketch(ctx, { strokes: l?.strokes ?? (l?.points ? [...strokes, { t: pen.tool, c: pen.color, s: pen.width, p: l.points }] : strokes) }, scale, ink);
  };
  useLayoutEffect(() => {
    const canvas = ref.current, fit = () => { const w = Math.round(canvas.clientWidth * (devicePixelRatio || 1)); if (canvas.width !== w) { canvas.width = w; canvas.height = Math.round((w * size.h) / size.w); } paint(); };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(canvas);
    return () => watch.disconnect();
  });
  const at = (e) => { const r = ref.current.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * size.w, ((e.clientY - r.top) / r.height) * size.h, e.pointerType === "pen" ? e.pressure : MOUSE_PRESSURE]; };
  const add = (e) => {
    for (const p of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) {
      const [x, y, pressure] = at(p), l = live.current;
      live.current = pen.tool === "eraser" || e.buttons & 32 ? { strokes: erase(l.strokes ?? strokes, x, y, pen.width) } : { points: withPoint(l.points ?? [], x, y, pressure) };
    }
    paint();
  };
  const down = (e) => { if (e.button !== 0 && e.button !== 5) return; e.preventDefault(); ref.current.setPointerCapture(e.pointerId); live.current = {}; add(e); };
  const up = () => {
    const l = live.current;
    live.current = null;
    if (l?.strokes) commit(l.strokes); else if (l?.points?.length) commit([...strokes, roundedStroke({ t: pen.tool, c: pen.color, s: pen.width, p: l.points })]);
  };
  return <canvas ref={ref} className="sk-canvas" style={{ aspectRatio: `${size.w} / ${size.h}`, background: page }} aria-label="Drawing area" onPointerDown={down} onPointerMove={(e) => live.current && add(e)} onPointerUp={up} onPointerCancel={() => { live.current = null; paint(); }} />;
}

export function SketchSheet({ sketch, done }) {
  const [start] = useState(() => sketchOf(sketch) ?? { ...SKETCH_SIZE, strokes: [] }), [look] = useState(pageLook), [busy, setBusy] = useState(false);
  const [pen, setPen] = useState({ tool: "pen", color: "ink", width: 3 }), box = useRef(null);
  const { strokes, commit, undo, redo, canUndo, canRedo } = useStrokes(start.strokes);
  useEffect(() => { box.current.focus(); }, []);
  const cancel = async () => { if (!canUndo || (await confirm({ title: "Discard this drawing?", text: "The strokes you drew now are lost.", action: "Discard", danger: true }))) setState({ overlay: null }); };
  const finish = () => attempt("Could not save the sketch", async () => {
    if (busy || !strokes.length) return;
    setBusy(true);
    try {
      const next = { ...(sketch ?? {}), w: start.w, h: start.h, strokes }, blob = await pictureOf(next);
      const assetId = await window.draft.putAsset(new Uint8Array(await blob.arrayBuffer()), "png");
      setState({ overlay: null });
      done({ assetId, sketch: next });
    } finally { setBusy(false); }
  });
  const keys = (e) => {
    const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
    const run = mod && key === "enter" ? finish : mod && key === "z" ? (e.shiftKey ? redo : undo) : mod && key === "y" ? redo : key === "escape" ? cancel : null;
    if (run) { e.preventDefault(); run(); }
    e.stopPropagation(); // the page's own shortcuts wait until the sheet is closed
  };
  const set = (patch) => setPen((p) => ({ ...p, ...patch }));
  return (
    <div className="shade sk-shade"><div ref={box} className="modal sketch" tabIndex={-1} role="dialog" aria-modal="true" aria-label="Sketch" onKeyDown={keys}>
      <div className="sk-bar">
        {TOOLS.map(([id, icon, label]) => <IconButton key={id} icon={icon} label={label} active={pen.tool === id} onClick={() => set({ tool: id })} />)}<i />
        {COLORS.map((c) => <button key={c} type="button" aria-label={c === "ink" ? "Ink" : c} title={c === "ink" ? "Ink: follows the page's text" : c} aria-pressed={pen.color === c} className={cx("swatch", pen.color === c && "on")} style={{ background: c === "ink" ? look.textColor : c }} onClick={() => set({ color: c, tool: pen.tool === "eraser" ? "pen" : pen.tool })} />)}<i />
        <input type="range" min={1} max={12} step={0.5} value={pen.width} aria-label="Width" onInput={(e) => set({ width: Number(e.currentTarget.value) })} /><span className="spacer" />
        <IconButton icon="undo" label="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo} /><IconButton icon="redo" label="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={redo} /><IconButton icon="trash" label="Clear" disabled={!strokes.length} onClick={() => commit([])} />
      </div>
      <Canvas size={start} strokes={strokes} pen={pen} ink={look.textColor} page={look.pageColor} commit={commit} />
      <div className="buttons"><button type="button" className="button" onClick={cancel}>Cancel</button><button type="button" className="button primary" disabled={!strokes.length || busy} onClick={finish}><Icon name="check" size={14} /> Done</button></div>
    </div></div>
  );
}
