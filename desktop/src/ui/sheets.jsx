// Present mode, the keyboard shortcuts sheet and the import preview.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { slidesOf } from "../core/slides.js";
import { resolveStyle } from "../core/styles.js";
import { includesFolded } from "../core/text.js";
import { getState, setState, useStore } from "./store.js";
import { attempt } from "./actions/feedback.js";
import { importNotes } from "./actions/import.js";
import { flushDocs } from "./actions/save.js";
import { SHORTCUT_LIST } from "./shortcutlist.js";
import { Icon } from "./icons.jsx";
import { Modal } from "./modal.jsx";
import { cx, IconButton } from "./widgets.jsx";

const close = () => setState({ overlay: null });

/* ---------- Present ---------- */

const NEXT = ["ArrowRight", "ArrowDown", " ", "Enter", "PageDown"], BEFORE = ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"];
export async function present(docId) { await flushDocs(); setState({ panel: null, overlay: { kind: "present", docId } }); }

/** Fills the screen while it is shown and gives the window its old size back. */
function useFullScreen() {
  useEffect(() => {
    if (getState().window?.fullScreen) return undefined;
    const toggle = () => attempt("Window", () => window.draft.windowAction("fullscreen"));
    toggle();
    return () => { if (getState().window?.fullScreen) toggle(); };
  }, []);
}
const Line = ({ line }) => <p className={`slide-${line.kind}`} style={{ marginLeft: `${line.depth * 1.6}em` }}>{["task", "done"].includes(line.kind) && <Icon name={line.kind === "done" ? "squareCheck" : "square"} size="0.9em" />}<span>{line.text}</span></p>;

export function Present({ docId }) {
  const doc = useStore((s) => s.docs[docId]), styles = useStore((s) => s.library.userStyles), [at, setAt] = useState(0), ref = useRef(null);
  const slides = useMemo(() => slidesOf(doc.content, doc.title || "Untitled"), [doc]), look = resolveStyle(doc.appearance, styles);
  useFullScreen();
  useEffect(() => { ref.current.focus(); }, []);
  const go = (d) => setAt((i) => Math.min(Math.max(0, i + d), slides.length - 1));
  const keys = (e) => {
    if (NEXT.includes(e.key)) go(1); else if (BEFORE.includes(e.key)) go(-1); else if (e.key === "Escape") close(); else return;
    e.preventDefault(); e.stopPropagation();
  };
  const slide = slides[Math.min(at, slides.length - 1)];
  return (
    <div ref={ref} tabIndex={-1} className={cx("present", `font-${look.font}`, at === 0 && "first")} role="dialog" aria-modal="true" aria-label="Presentation. Arrow keys change slides, Escape ends." style={{ background: look.pageColor, color: look.textColor, "--doc-accent": look.accent }} onKeyDown={keys} onClick={() => go(1)}>
      <div key={at} aria-live="polite"><h1>{slide.title}</h1>{slide.lines.map((l, i) => <Line key={i} line={l} />)}</div>
      <small aria-label={`Slide ${at + 1} of ${slides.length}`}>{at + 1} / {slides.length}</small>
    </div>
  );
}

/* ---------- Keyboard shortcuts ---------- */

export function ShortcutsSheet() {
  const [query, setQuery] = useState(""), q = query.trim();
  const found = SHORTCUT_LIST.filter((s) => !q || [s.title, s.group, s.keys].some((x) => includesFolded(x, q)));
  return (
    <Modal close={close} className="quick shortcuts" label="Keyboard Shortcuts">
      <div className="quick-field"><Icon name="search" size={16} /><input value={query} placeholder="Search shortcuts" aria-label="Search keyboard shortcuts" onInput={(e) => setQuery(e.currentTarget.value)} /><IconButton icon="close" label="Close" onClick={close} /></div>
      <div className="quick-list">{[...Map.groupBy(found, (s) => s.group)].map(([group, list]) => <section key={group}><h5>{group}</h5>{list.map((s) => <div key={s.title} className="shortcut"><span>{s.title}</span><kbd>{s.keys}</kbd></div>)}</section>)}{!found.length && <p className="panel-note">No shortcut matches “{q}”.</p>}</div>
    </Modal>
  );
}

/* ---------- Import ---------- */

export function ImportPreview({ notes, folders, styles, unreadable }) {
  const [chosen, setChosen] = useState(() => new Set(notes.filter((n) => !n.exists).map((n) => n.doc.id)));
  const toggle = (id) => setChosen((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });
  const picked = notes.filter((n) => chosen.has(n.doc.id));
  return (
    <Modal close={close} className="import" label="Import Preview">
      <div className="panel-head"><h3>Import {notes.length} note{notes.length === 1 ? "" : "s"}</h3><IconButton icon="close" label="Close" onClick={close} /></div>
      <div className="modal-scroll"><div className="sheet">{notes.map(({ doc, exists }) => <label key={doc.id} className="option"><input type="checkbox" checked={chosen.has(doc.id)} onChange={() => toggle(doc.id)} /><div><b>{doc.title || "Untitled"}</b>{exists && <p>A note with this title exists.</p>}</div></label>)}</div></div>
      {unreadable > 0 && <p className="panel-note">{unreadable} note{unreadable === 1 ? "" : "s"} could not be read and will be left out.</p>}
      <div className="buttons"><button type="button" className="button" onClick={close}>Cancel</button><button type="button" className="button primary" disabled={!picked.length} onClick={() => importNotes(picked, { folders, styles })}>Import{picked.length ? ` ${picked.length}` : ""}</button></div>
    </Modal>
  );
}
