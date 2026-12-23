// Everything above the screen: menus, dialogs, toast, Quick Open and the image view.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { folderPath, liveDocs, titleOf } from "../core/library.js";
import { includesFolded } from "../core/text.js";
import { blockHits } from "../core/vaultindex.js";
import { assetURL } from "../editor/schema.js";
import { setState, useStore } from "./store.js";
import { createDoc } from "./actions/library.js";
import { openDoc } from "./actions/tabs.js";
import { ImportPreview, Present, ShortcutsSheet } from "./sheets.jsx";
import { MenuIn, Toast } from "./menu.jsx";
import { Modal } from "./modal.jsx";
import { CoverCrop } from "./covercrop.jsx";
import { SketchSheet } from "./sketch.jsx";
import { StyleGallery } from "./stylegallery.jsx";
import { TemplatePicker } from "./templates.jsx";
import { ReportSheet } from "./report.jsx";
import { UpdateSheet, WhatsNew } from "./updatesheet.jsx";
import { Versions } from "./versions.jsx";
import { Welcome } from "./welcome.jsx";
import { Icon } from "./icons.jsx";
import { AgentReview } from "./agentreview.jsx";
import { AssistantConsent, AssistantPreview } from "./assistantsheets.jsx";
import { cx, IconButton } from "./widgets.jsx";

const closeOverlay = () => setState({ overlay: null });

/* ---------- Dialogs ---------- */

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

function ImageView({ attrs }) {
  return <div className="shade lightbox" onClick={closeOverlay}><img src={attrs.assetId ? assetURL(attrs.assetId) : attrs.src} alt={attrs.alt ?? ""} /><IconButton icon="close" label="Close" onClick={closeOverlay} /></div>;
}

const OVERLAYS = { coverCrop: CoverCrop, quickOpen: QuickOpen, styles: StyleGallery, history: Versions, image: ImageView, sketch: SketchSheet, templates: TemplatePicker, agent: AgentReview, assistantConsent: AssistantConsent, assistantPreview: AssistantPreview, welcome: Welcome, whatsNew: WhatsNew, report: ReportSheet, update: UpdateSheet, present: Present, shortcuts: ShortcutsSheet, import: ImportPreview };
export function Overlays() {
  const overlay = useStore((s) => s.overlay), dialog = useStore((s) => s.dialog), menu = useStore((s) => s.menu), toast = useStore((s) => s.toast);
  const View = overlay && OVERLAYS[overlay.kind];
  return (
    <>
      {View && <View {...overlay} />}{dialog && <Dialog key={dialog.title} dialog={dialog} />}<MenuIn menu={menu} page={document} />
      <Toast toast={toast} />
    </>
  );
}
