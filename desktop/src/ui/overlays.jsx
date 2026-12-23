// Everything above the screen: menus, dialogs, toast, Quick Open, style gallery, versions and the image view.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { relativeTime } from "../core/days.js";
import { diffLines, linesOf } from "../core/diff.js";
import { folderPath, liveDocs, titleOf } from "../core/library.js";
import { presetStyles, builtInStyles } from "../core/styles-data.js";
import { includesFolded } from "../core/text.js";
import { blockHits } from "../core/vaultindex.js";
import { assetURL } from "../editor/schema.js";
import { setState, useStore } from "./store.js";
import { attempt, closeMenu, confirm, hideToast } from "./actions/feedback.js";
import { createDoc, restoreVersion, saveVersion, setAppearance } from "./actions/library.js";
import { setLibrary } from "./actions/save.js";
import { openDoc } from "./actions/tabs.js";
import { SketchSheet } from "./sketch.jsx";
import { TemplatePicker } from "./templates.jsx";
import { Welcome } from "./welcome.jsx";
import { Icon } from "./icons.jsx";
import { AgentReview } from "./agentreview.jsx";
import { AssistantConsent, AssistantPreview } from "./assistantsheets.jsx";
import { cx, IconButton, StyleThumb, Swatches, useFloating, useOutside } from "./widgets.jsx";

const closeOverlay = () => setState({ overlay: null });

/* ---------- Menu ---------- */

function MenuItem({ item, onSub }) {
  if (item === "-") return <hr />;
  if (item.emoji) return <div className="emoji">{item.emoji.map((e) => <button key={e} type="button" onClick={() => { closeMenu(); item.pick(e); }}>{e}</button>)}</div>;
  if (item.swatches) return <div className="menu-swatches"><Swatches custom label={item.label} colors={item.swatches} value={item.value} onPick={(c) => { closeMenu(); item.pick(c); }} /></div>;
  const run = () => { if (item.items) { onSub(item); return; } closeMenu(); item.run(); };
  return <button type="button" role="menuitem" disabled={item.disabled} className={cx(item.danger && "danger")} onClick={run}><Icon name={item.checked ? "check" : item.icon ?? "blank"} size={15} style={item.checked || item.icon ? undefined : { visibility: "hidden" }} /><span>{item.label}</span>{item.hint && <kbd>{item.hint}</kbd>}{item.items && <Icon name="chevronRight" size={13} />}</button>;
}
function Menu({ menu }) {
  const [sub, setSub] = useState(null);
  const items = sub?.items ?? menu.items;
  const [ref, style] = useFloating(menu.rect);
  useOutside(ref, closeMenu);
  useEffect(() => { ref.current?.querySelector("button:not(:disabled)")?.focus({ preventScroll: true }); }, [sub]);
  // Heard before the page: after a right-click in text the editor keeps the focus and would take these keys.
  useEffect(() => {
    const keys = (e) => {
      const all = [...ref.current.querySelectorAll("button:not(:disabled)")], i = all.indexOf(document.activeElement), down = e.key === "ArrowDown";
      if (down || e.key === "ArrowUp") all.at(down ? (i + 1) % all.length : Math.max(i, 0) - 1)?.focus();
      else if (e.key === "Escape") closeMenu();
      else if (e.key === "ArrowLeft" && sub) setSub(null);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    addEventListener("keydown", keys, true);
    return () => removeEventListener("keydown", keys, true);
  }, [sub]);
  return <div ref={ref} className="menu" style={style} role="menu">{sub && <button type="button" className="menu-back" onClick={() => setSub(null)}><Icon name="back" size={14} /><span>{sub.label}</span></button>}{items.map((item, i) => <MenuItem key={item.label ?? i} item={item} onSub={setSub} />)}</div>;
}

/* ---------- Dialogs ---------- */

export function Modal({ children, close, className, label }) {
  const ref = useRef(null);
  useEffect(() => {
    const before = document.activeElement;
    if (!ref.current.contains(document.activeElement)) (ref.current.querySelector("input,[data-first]") ?? ref.current).focus();
    return () => before instanceof HTMLElement && before.isConnected && before.focus({ preventScroll: true });
  }, []);
  const keys = (e) => {
    if (e.key === "Escape") { e.stopPropagation(); close(); return; }
    if (e.key !== "Tab") return;
    const all = [...ref.current.querySelectorAll("button:not(:disabled),input,select,[tabindex='0']")];
    const edge = e.shiftKey ? all[0] : all.at(-1);
    if (document.activeElement === edge || document.activeElement === ref.current) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0])?.focus(); }
  };
  return <div className="shade" onPointerDown={(e) => e.target === e.currentTarget && close()}><div ref={ref} tabIndex={-1} className={cx("modal", className)} role="dialog" aria-modal="true" aria-label={label} onKeyDown={keys}>{children}</div></div>;
}
function Dialog({ dialog: d }) {
  const input = useRef(null);
  const cancel = () => d.done(d.kind === "prompt" ? null : false);
  const submit = (e) => { e.preventDefault(); d.done(d.kind === "prompt" ? input.current.value : true); };
  useEffect(() => { input.current?.select(); }, []);
  return <Modal close={cancel} className="dialog" label={d.title}><form onSubmit={submit}><h3>{d.title}</h3>{d.text && <p>{d.text}</p>}{d.kind === "prompt" && <input ref={input} className="text-input" defaultValue={d.value ?? ""} placeholder={d.placeholder} aria-label={d.title} />}<div className="buttons"><button type="button" className="button" data-first={d.danger ? "" : undefined} onClick={cancel}>Cancel</button><button type="submit" className={cx("button primary", d.danger && "danger")}>{d.action ?? "OK"}</button></div></form></Modal>;
}

/* ---------- Quick Open ---------- */

const RECENT = 12;
function QuickOpen() {
  const lib = useStore((s) => s.library), index = useStore((s) => s.index), [query, setQuery] = useState(""), [at, setAt] = useState(0), list = useRef(null);
  const items = useMemo(() => {
    const docs = liveDocs(lib).sort((a, b) => Number(b.starred) - Number(a.starred) || b.viewedAt - a.viewedAt), q = query.trim();
    const place = (m) => folderPath(lib, m.folderId).at(-1)?.name ?? "Unsorted";
    const found = (q ? docs.filter((m) => q.split(/\s+/).every((t) => includesFolded(titleOf(m), t))) : docs).slice(0, RECENT).map((m) => ({ key: m.id, icon: "doc", label: titleOf(m), hint: place(m), open: () => openDoc(m.id) }));
    const blocks = q ? blockHits(index, q, new Set(docs.map((m) => m.id))).map(({ doc, block }) => ({ key: `${doc}${block.id}`, icon: block.heading ? "hash" : "text", label: block.text, hint: titleOf(lib.docs[doc]), open: () => openDoc(doc, block.id) })) : [];
    return [...found, ...blocks, ...(q ? [{ key: "new", icon: "plus", label: `New document “${q}”`, open: () => createDoc({ title: q }) }] : [])];
  }, [query, lib.docs, index]);
  const pick = (i) => { closeOverlay(); items[i]?.open(); };
  const keys = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length); }
    if (e.key === "Enter") { e.preventDefault(); pick(at); }
  };
  useLayoutEffect(() => { list.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" }); }, [at]);
  return <Modal close={closeOverlay} className="quick" label="Quick Open"><div className="quick-field"><Icon name="search" size={16} /><input value={query} placeholder="Open a document or find a block…" aria-label="Open a document or find a block" onInput={(e) => { setQuery(e.currentTarget.value); setAt(0); }} onKeyDown={keys} /></div><div ref={list} className="quick-list">{items.map((it, i) => <button key={it.key} type="button" tabIndex={-1} className={cx(i === at && "on")} onMouseMove={() => i !== at && setAt(i)} onClick={() => pick(i)}><Icon name={it.icon} size={15} /><span>{it.label}</span><small>{it.hint}</small></button>)}</div></Modal>;
}

/* ---------- Style gallery ---------- */

function StyleGallery({ docId }) {
  const lib = useStore((s) => s.library), current = useStore((s) => s.docs[docId]?.appearance.styleId), [query, setQuery] = useState("");
  const match = (s) => !query.trim() || includesFolded(s.name, query.trim());
  const groups = [["Your styles", lib.userStyles, true], ["Draft styles", builtInStyles], ["Backdrops", presetStyles]].map(([t, l, own]) => [t, l.filter(match), own]).filter(([, l]) => l.length);
  const remove = async (s) => { if (await confirm({ title: `Delete the style “${s.name}”?`, text: "Documents that use it return to Paper, with their own changes kept.", action: "Delete", danger: true })) setLibrary((l) => ({ ...l, userStyles: l.userStyles.filter((x) => x.id !== s.id) })); };
  return (
    <Modal close={closeOverlay} className="gallery-modal" label="Style Gallery">
      <div className="panel-head"><h3>Style Gallery</h3><IconButton icon="close" label="Close" onClick={closeOverlay} /></div>
      <div className="field"><Icon name="search" size={14} /><input value={query} placeholder="Search styles" aria-label="Search styles" onInput={(e) => setQuery(e.currentTarget.value)} /></div>
      <div className="modal-scroll">{groups.map(([title, list, own]) => <section key={title}><h5>{title}</h5><div className="style-grid">{list.map((s) => <div key={s.id} className={cx("style-cell", current === s.id && "on")}><button type="button" aria-label={s.name} onClick={() => { setAppearance(docId, (a) => ({ ...a, styleId: s.id, overrides: {} })); closeOverlay(); }}><StyleThumb tokens={s.tokens} name={s.name} /></button><span>{s.name}{own && <IconButton icon="trash" size={12} label={`Delete ${s.name}`} onClick={() => remove(s)} />}</span></div>)}</div></section>)}</div>
    </Modal>
  );
}

/* ---------- Versions ---------- */

const SOURCES = { manual: "Saved by you", "before-restore": "Before a restore", auto: "Automatic" };
function Versions({ docId }) {
  const doc = useStore((s) => s.docs[docId]), saved = useStore((s) => s.save[docId]);
  const [list, setList] = useState(null), [picked, setPicked] = useState(null), [old, setOld] = useState(null), [tick, setTick] = useState(0);
  useEffect(() => { attempt("Could not read the versions", () => window.draft.snapshots(docId)).then((l) => { setList(l ?? []); setPicked((p) => p ?? l?.[0]?.name ?? null); }); }, [docId, tick, saved]);
  useEffect(() => { let live = true; setOld(null); if (picked) attempt("Could not read the version", () => window.draft.loadSnapshot(docId, picked)).then((d) => { if (live) setOld(d); }); return () => { live = false; }; }, [picked]);
  const diff = useMemo(() => (old && doc ? diffLines(linesOf(old), linesOf(doc)) : null), [old, doc]);
  const restore = async () => { if (await confirm({ title: "Restore this version?", text: "The document as it is now is saved in the history first.", action: "Restore" })) restoreVersion(docId, picked); };
  return (
    <Modal close={closeOverlay} className="versions" label="Version History">
      <div className="panel-head"><h3>Version History</h3><button type="button" className="button small" onClick={async () => { await saveVersion(docId); setTick(tick + 1); }}>Save Version Now</button><IconButton icon="close" label="Close" onClick={closeOverlay} /></div>
      {list?.length === 0 ? <div className="empty-state"><p>Versions are saved as you write, at most one every ten minutes.</p></div> : (
        <div className="versions-body"><div className="versions-list">{list?.map((v) => <button key={v.name} type="button" className={cx(picked === v.name && "on")} onClick={() => setPicked(v.name)}><b>{new Date(v.savedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</b><small>{SOURCES[v.source] ?? SOURCES.auto} · {relativeTime(v.savedAt)}</small></button>)}</div>
          <div className="versions-diff"><p className="panel-note">Red lines are only in this version. Green lines were added since.</p>{diff?.map((l, i) => <p key={i} className={l.kind}>{l.text || "\u00a0"}</p>)}</div></div>
      )}
      {picked && <div className="buttons"><button type="button" className="button primary" disabled={!old} onClick={restore}>Restore…</button></div>}
    </Modal>
  );
}

function ImageView({ attrs }) {
  return <div className="shade lightbox" onClick={closeOverlay}><img src={attrs.assetId ? assetURL(attrs.assetId) : attrs.src} alt={attrs.alt ?? ""} /><IconButton icon="close" label="Close" onClick={closeOverlay} /></div>;
}

const OVERLAYS = { quickOpen: QuickOpen, styles: StyleGallery, history: Versions, image: ImageView, sketch: SketchSheet, templates: TemplatePicker, agent: AgentReview, assistantConsent: AssistantConsent, assistantPreview: AssistantPreview, welcome: Welcome };
export function Overlays() {
  const overlay = useStore((s) => s.overlay), dialog = useStore((s) => s.dialog), menu = useStore((s) => s.menu), toast = useStore((s) => s.toast);
  const View = overlay && OVERLAYS[overlay.kind];
  return (
    <>
      {View && <View {...overlay} />}{dialog && <Dialog key={dialog.title} dialog={dialog} />}{menu && <Menu key={`${menu.rect.left},${menu.rect.top}`} menu={menu} />}
      {toast && <div className="toast" role="status"><span>{toast.text}</span>{toast.action && <button type="button" onClick={() => { hideToast(); toast.action.run(); }}>{toast.action.label}</button>}</div>}
    </>
  );
}
