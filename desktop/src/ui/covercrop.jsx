// Crop and reposition a cover. The picture stays whole; only the crop and its ratio are stored (CoverCrop.swift).
import { useEffect, useRef, useState } from "preact/hooks";
import { clampedCrop, DEFAULT_RATIO, effectiveCrop, fittedCrop, RATIOS, ratioValue } from "../core/cover.js";
import { assetURL } from "../editor/schema.js";
import { getState, setState } from "./store.js";
import { setAppearance } from "./actions/library.js";
import { toast } from "./actions/feedback.js";
import { Modal } from "./modal.jsx";
import { IconButton, Segmented } from "./widgets.jsx";

const BOX = { width: 620, height: 340 }, NUDGE = 0.01;
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const close = () => setState({ overlay: null });

/** Follows the pointer from here until it is released; `move` gets the distance in fractions of the picture. */
function drag(event, stage, move) {
  event.preventDefault(); event.stopPropagation();
  const { width, height } = stage.getBoundingClientRect(), x = event.clientX, y = event.clientY;
  const moved = (e) => move((e.clientX - x) / width, (e.clientY - y) / height);
  addEventListener("pointermove", moved);
  addEventListener("pointerup", () => removeEventListener("pointermove", moved), { once: true });
}
const percentages = ({ x, y, w, h }) => ({ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });

export function CoverCrop({ docId }) {
  const [cover] = useState(() => getState().docs[docId].appearance.cover);
  const [ratio, setRatio] = useState(cover.ratio ?? DEFAULT_RATIO), [crop, setCrop] = useState(null), [size, setSize] = useState(null);
  const stage = useRef(null), aspect = size ? size.width / size.height : 1;
  useEffect(() => { if (size) stage.current.focus(); }, [size]);
  const loaded = ({ currentTarget: { naturalWidth: w, naturalHeight: h } }) => {
    const scale = Math.min(BOX.width / w, BOX.height / h);
    setSize({ width: w * scale, height: h * scale });
    setCrop(effectiveCrop(cover, w / h));
  };
  const choose = (id) => { setRatio(id); if (id !== "free") setCrop(fittedCrop(ratioValue(id), aspect, crop.x + crop.w / 2, crop.y + crop.h / 2)); };
  const keys = (e) => { const by = ARROWS[e.key]; if (by) { e.preventDefault(); setCrop(clampedCrop({ ...crop, x: crop.x + by[0] * NUDGE, y: crop.y + by[1] * NUDGE })); } };
  const resize = (e) => drag(e, stage.current, (dx, dy) => { const w = crop.w + dx, value = ratioValue(ratio); setCrop(clampedCrop({ ...crop, w, h: value ? (w * aspect) / value : crop.h + dy })); });
  const reset = () => { setRatio(DEFAULT_RATIO); setCrop(fittedCrop(ratioValue(DEFAULT_RATIO), aspect, 0.5, cover.focalY ?? 0.5)); };
  const apply = () => { setAppearance(docId, (a) => (a.cover ? { ...a, cover: { ...a.cover, crop, ratio, focalY: crop.y + crop.h / 2 } } : a)); close(); };
  return (
    <Modal close={close} className="crop" label="Crop Cover">
      <div className="panel-head"><h3>Crop Cover</h3><IconButton icon="close" label="Cancel" onClick={close} /></div>
      <div className="crop-stage" ref={stage} tabIndex={0} role="application" aria-label="Crop area. Drag or use the arrow keys to move it." style={size ? { width: `${size.width}px`, height: `${size.height}px` } : { height: "120px" }} onKeyDown={keys}>
        <img src={assetURL(cover.assetId)} alt="" draggable={false} onLoad={loaded} onError={() => { toast("The cover image could not be read."); close(); }} />
        {crop && <div className="crop-frame" style={percentages(crop)} onPointerDown={(e) => { stage.current.focus(); drag(e, stage.current, (dx, dy) => setCrop(clampedCrop({ ...crop, x: crop.x + dx, y: crop.y + dy }))); }}><span className="crop-handle" title="Resize" onPointerDown={resize} /></div>}
      </div>
      <Segmented label="Ratio" value={ratio} options={RATIOS} onChange={choose} />
      <p className="panel-note">Drag the frame to reposition, the corner to resize. Arrow keys move it in small steps.</p>
      <div className="buttons"><button type="button" className="button" onClick={reset}>Reset</button><span className="spacer" /><button type="button" className="button" onClick={close}>Cancel</button><button type="button" className="button primary" disabled={!crop} onClick={apply}>Apply</button></div>
    </Modal>
  );
}
