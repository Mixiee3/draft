// Small shared controls.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { drawBackdrop, backdropAsset } from "./draw.js";
import { assetURL } from "../editor/schema.js";
import { Icon } from "./icons.jsx";

const cx = (...names) => names.filter(Boolean).join(" ");
export { cx };
/** Preact does not add units to numeric styles. */
export const px = (n) => `${Math.round(n)}px`;

export function IconButton({ icon, label, active, size, className, ...rest }) {
  return <button type="button" className={cx("icon-btn", active && "active", className)} title={label} aria-label={label} aria-pressed={active == null ? undefined : !!active} {...rest}><Icon name={icon} size={size ?? 15} /></button>;
}
export function Switch({ on, onChange, label }) {
  return <button type="button" role="switch" aria-checked={!!on} aria-label={label} className={cx("switch", on && "on")} onClick={() => onChange(!on)}><span /></button>;
}
export function Segmented({ value, options, onChange, label }) {
  return (
    <div className="segmented" role="tablist" aria-label={label}>
      {options.map((o) => <button key={o.id} type="button" role="tab" aria-selected={value === o.id} title={o.title ?? o.label} className={cx(value === o.id && "on")} onClick={() => onChange(o.id)}>{o.icon ? <Icon name={o.icon} size={15} /> : o.label}{o.count > 0 && <i>{o.count}</i>}</button>)}
    </div>
  );
}
export function Checkbox({ checked, onChange, label }) {
  return <button type="button" role="checkbox" aria-checked={checked} aria-label={label} className={cx("round-check", checked && "on")} onClick={(e) => { e.stopPropagation(); onChange(!checked); }}>{checked && <Icon name="check" size={11} stroke={3} />}</button>;
}
export function Swatches({ colors, value, onPick, custom, label }) {
  return (
    <div className="swatches" role="group" aria-label={label}>
      {colors.map((c) => <button key={c} type="button" title={c} aria-label={c} className={cx("swatch", value?.toLowerCase() === c && "on")} style={{ background: c }} onClick={() => onPick(c)} />)}
      {custom && <label className="swatch custom" title="Custom colour"><input type="color" value={/^#[0-9a-f]{6}$/i.test(value ?? "") ? value : "#888888"} onInput={(e) => onPick(e.currentTarget.value)} /></label>}
    </div>
  );
}

export function useOutside(ref, close, active = true) {
  useEffect(() => {
    if (!active) return undefined;
    const down = (e) => { if (ref.current && !ref.current.contains(e.target)) close(); };
    const view = ref.current?.ownerDocument.defaultView ?? window; // the Assistant can be in a window of its own
    view.addEventListener("pointerdown", down, true);
    return () => view.removeEventListener("pointerdown", down, true);
  }, [active, close]);
}

/** Position a floating element near `rect` and keep it inside the window. */
export function useFloating(rect, { side = "bottom", gap = 6 } = {}) {
  const ref = useRef(null);
  const [style, setStyle] = useState({ visibility: "hidden" });
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !rect) return undefined;
    const place = () => {
      const { offsetWidth: w, offsetHeight: h } = node, { innerWidth, innerHeight } = node.ownerDocument.defaultView, M = 8;
      const above = side === "top" ? rect.top - h - gap >= M : rect.bottom + gap + h > innerHeight - M && rect.top - h - gap >= M;
      const top = above ? rect.top - h - gap : rect.bottom + gap;
      const left = side === "top" ? (rect.left + rect.right) / 2 - w / 2 : rect.left;
      setStyle({ left: px(Math.max(M, Math.min(left, innerWidth - w - M))), top: px(Math.max(M, Math.min(top, innerHeight - h - M))) });
    };
    place();
    const sized = new ResizeObserver(place); // it can grow while it is open
    sized.observe(node);
    return () => sized.disconnect();
  }, [rect?.left, rect?.top, rect?.bottom, rect?.right, side]);
  return [ref, style];
}

/** A small panel attached to a button; Esc or a click elsewhere closes it. */
export function Popover({ rect, close, className, label, children }) {
  const [ref, style] = useFloating(rect);
  useOutside(ref, close);
  useEffect(() => { ref.current?.querySelector("input,button,select")?.focus({ preventScroll: true }); }, []);
  const keys = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
  return <div ref={ref} className={cx("popover", className)} style={style} role="dialog" aria-label={label} onKeyDown={keys}>{children}</div>;
}
/** A text field that reports its value on Enter or when it loses focus; Esc puts the old text back. */
export function CommitInput({ value, onCommit, ...rest }) {
  const ref = useRef(null);
  useLayoutEffect(() => { ref.current.value = value; }, [value]);
  const commit = (field) => { const text = field.value; if (text !== value && onCommit(text) === false) field.value = value; }; // the field may be on its way out
  const keys = (e) => { if (e.key === "Enter") { e.preventDefault(); commit(e.currentTarget); } if (e.key === "Escape") e.currentTarget.value = value; };
  return <input ref={ref} defaultValue={value} onBlur={(e) => commit(e.currentTarget)} onKeyDown={keys} {...rest} />;
}

/** A backdrop drawn once per size: typing and scrolling never redraw it. */
export function Backdrop({ backdrop, className }) {
  const canvas = useRef(null);
  const asset = backdropAsset(backdrop);
  useLayoutEffect(() => {
    if (asset) return undefined;
    const node = canvas.current;
    const draw = () => {
      const { clientWidth: w, clientHeight: h } = node.parentElement, scale = devicePixelRatio || 1;
      if (!w || !h) return;
      node.width = Math.round(w * scale); node.height = Math.round(h * scale);
      const ctx = node.getContext("2d");
      ctx.scale(scale, scale);
      drawBackdrop(ctx, w, h, backdrop);
    };
    let frame = 0;
    const watch = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw); });
    draw();
    watch.observe(node.parentElement);
    return () => { cancelAnimationFrame(frame); watch.disconnect(); };
  }, [backdrop, asset]);
  return (
    <div className={cx("backdrop", backdrop.blur && "blur", backdrop.effect === "faded" && "faded", className)} aria-hidden="true">
      {asset ? <img src={assetURL(asset)} alt="" /> : <canvas ref={canvas} />}
    </div>
  );
}

/** A slider with its value beside it. It reports every step while it moves. */
export function Slider({ label, title, value, min = 0, max = 1, step = 0.05, shown, onInput }) {
  return <label className="slider"><span>{title ?? label}</span><input type="range" aria-label={label} aria-valuetext={shown} min={min} max={max} step={step} value={value} onInput={(e) => onInput(Number(e.currentTarget.value))} /><output>{shown}</output></label>;
}
export const percent = (n) => `${Math.round(n * 100)}%`;
/** A colour field; it reports while the colour is being chosen. */
export const ColorField = ({ label, value, onInput }) => <input type="color" className="color-field" aria-label={label} title={label} value={value} onInput={(e) => onInput(e.currentTarget.value)} />;

/** The little page used in the style gallery and panel. */
export function StyleThumb({ tokens, name, big }) {
  return (
    <div className={cx("style-thumb", big && "big")}>
      <Backdrop backdrop={tokens.backdrop} />
      <div className={`mini-page font-${tokens.font}`} style={{ background: tokens.pageColor, color: tokens.textColor }}><b>{name}</b><i /><i /><i /></div>
    </div>
  );
}
export const MiniPage = ({ meta }) => <span className="doc-thumb" style={{ background: meta?.tint }}><span><i /><i /><i /></span></span>;
