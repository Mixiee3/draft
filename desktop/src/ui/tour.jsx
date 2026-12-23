// The tour's card and the light around what it talks about (Onboarding.swift).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import * as T from "./actions/tour.js";
import { chosenModel, refreshInfo } from "./actions/assistant.js";
import { useStore } from "./store.js";
import { sizeOf } from "./assistant.jsx";
import { cx, px } from "./widgets.jsx";

const MARGIN = 16, INSET = 8, LOOK_MS = 120, PAGE = { width: 760, height: 160, top: 150 };
const SELECTORS = { sidebar: ".rail:not(.floating)", newNote: ".lib-head [data-tour=new-note], .tabs [data-tour=new-note]", page: ".doc-scroll", style: "[data-tour=style]", assistant: "[data-tour=assistant]" };

function spotOf(target) {
  const r = document.querySelector(SELECTORS[target])?.getBoundingClientRect();
  if (!r) return null;
  // The editor fills the window; the writing area at the top of the page is what is meant.
  if (target === "page") { const width = Math.min(PAGE.width, r.width - 48); return { left: r.left + (r.width - width) / 2, top: r.top + PAGE.top, width, height: PAGE.height }; }
  return { left: r.left - INSET, top: r.top - INSET, width: r.width + 2 * INSET, height: r.height + 2 * INSET };
}
function cardAt(spot, w, h) {
  const within = (v, size, full) => Math.min(full - MARGIN - size, Math.max(MARGIN, v));
  if (!spot) return { left: (innerWidth - w) / 2, top: (innerHeight - h) / 2 };
  const right = spot.left + spot.width, bottom = spot.top + spot.height;
  if (spot.top < 120 && spot.width < innerWidth / 2 && spot.height < innerHeight / 2) return { left: within(right - w, w, innerWidth), top: within(bottom + 16, h, innerHeight) };
  const side = right + 20 + w > innerWidth - MARGIN ? spot.left - 20 - w : right + 20;
  return side < MARGIN ? { left: within(spot.left + (spot.width - w) / 2, w, innerWidth), top: within(bottom + 20, h, innerHeight) } : { left: side, top: within(spot.top, h, innerHeight) };
}

/** Follows its target: the screen behind changes with the steps and with the window. */
function useSpot(target) {
  const [spot, setSpot] = useState(null);
  useLayoutEffect(() => {
    const look = () => { const next = spotOf(target); setSpot((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next)); };
    look();
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [target]);
  return spot;
}
/** Heard before the page: the editor behind keeps its selection and must not take these keys. */
function useKeys(step, card) {
  useEffect(() => {
    const keys = (e) => {
      const inside = card.current.contains(document.activeElement) && document.activeElement !== card.current;
      if (e.key === "Enter" && inside) return;
      if (e.key === "ArrowRight" || e.key === "Enter") T.go(step + 1); else if (e.key === "ArrowLeft") T.go(step - 1); else if (e.key === "Escape") T.finish();
      else if (e.key === "Tab") { const all = [...card.current.querySelectorAll("button")]; all.at((all.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1)) % all.length)?.focus(); }
      e.preventDefault(); e.stopPropagation();
    };
    addEventListener("keydown", keys, true);
    return () => removeEventListener("keydown", keys, true);
  }, [step]);
}

function Tour({ step }) {
  const { target, title, text, note } = T.STEPS[step], last = step === T.STEPS.length - 1, card = useRef(null), spot = useSpot(target), [at, setAt] = useState({ left: 0, top: 0 });
  const { info } = useStore((s) => s.assistant), model = chosenModel();
  useKeys(step, card);
  useEffect(() => { refreshInfo(); }, []);
  useLayoutEffect(() => { setAt(cardAt(spot, card.current.offsetWidth, card.current.offsetHeight)); }, [spot, step, info]);
  useEffect(() => { if (target !== "page") card.current.focus(); }, [step]);
  const box = spot && Object.fromEntries(Object.entries(spot).map(([k, v]) => [k, px(v)]));
  return (
    <div className="tour">
      <div className={cx("tour-spot", !spot && "none")} style={box ?? undefined} />
      <section ref={card} tabIndex={-1} className="tour-card" role="dialog" aria-modal="true" aria-label={`Tour step ${step + 1} of ${T.STEPS.length}: ${title}. ${text}`} style={{ left: px(at.left), top: px(at.top) }}>
        <header><b>{step + 1} of {T.STEPS.length}</b><button type="button" onClick={() => T.finish()}>Skip Tour</button></header>
        <h3>{title}</h3><p>{text}</p>{note && <small>{note}</small>}
        {last && info?.engine && !info.installed.includes(model.id) && <button type="button" className="button small" onClick={T.finishWithDownload}>Download Model ({sizeOf(model.bytes)})</button>}
        <footer><span className="dots" aria-hidden="true">{T.STEPS.map((s, i) => <i key={s.target} className={cx(i === step && "on")} />)}</span>{step > 0 && <button type="button" className="button small" onClick={() => T.go(step - 1)}>Back</button>}<button type="button" className="button small primary" onClick={() => T.go(step + 1)}>{last ? "Start Writing" : "Next"}</button></footer>
      </section>
    </div>
  );
}
export function TourLayer() { const step = useStore((s) => s.tour); return step === null ? null : <Tour step={step} />; }
