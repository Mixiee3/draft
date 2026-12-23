// A document: backdrop, page, title, editor, top bar and the panel at the right.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { addDays, dayLabel } from "../../core/days.js";
import { folderPath, titleOf } from "../../core/library.js";
import { mix, rgba } from "../../core/color.js";
import { styleForDisplay } from "../../core/styles.js";
import { DraftEditor } from "../../editor/editor.js";
import { assetURL } from "../../editor/schema.js";
import { getState, setState, useSettings, useStore } from "../store.js";
import { openMenu } from "../actions/feedback.js";
import { cropCover, openDaily, restoreDoc, setCover, todayKey } from "../actions/library.js";
import { activeEditor, changeDoc, ensureDoc, flushDocs, setActiveEditor } from "../actions/save.js";
import { closeTab, goBack, openDoc, openView } from "../actions/tabs.js";
import { moveItems } from "../menus.js";
import { makeHost } from "../editorhost.js";
import { Icon } from "../icons.jsx";
import { Backdrop, cx, IconButton } from "../widgets.jsx";
import { ImageBar } from "../imagebar.jsx";
import { insertMenu, SelectionToolbar, SuggestMenu, TableBar, BlockBar, BlockHandle } from "../toolbar.jsx";
import { FormatPanel } from "../panels/format.jsx";
import { StylePanel } from "../panels/style.jsx";
import { InfoPanel, SharePanel } from "../panels/info.jsx";

const PANELS = { format: FormatPanel, style: StylePanel, info: InfoPanel, share: SharePanel };
const undoStates = new Map(); // document id → { state, content }: undo survives switching tabs
const scrolls = new Map();
const UNDO_KEPT = 12, FLASH_MS = 1600;

export const pageVars = (t, dark) => ({
  "--page": t.pageColor, "--ink": t.textColor, "--doc-accent": t.accent, "--doc-accent-10": rgba(t.accent, dark ? 0.22 : 0.1), "--doc-accent-ink": mix(t.accent, t.textColor, dark ? 0.45 : 0.12),
  "--bc-alpha": dark ? "28%" : "22%", "--callout-alpha": dark ? "30%" : "24%", "--tint-from": dark ? "32%" : "20%", "--tint-to": dark ? "6%" : "3%",
});
export const pageClass = (t, settings) => cx("page", `font-${t.font}`, `sep-${t.separator}`, `tasks-${settings.completedTasks}`, `dates-${settings.dateStyle}`);

function Title({ id, title, onEnter }) {
  const ref = useRef(null);
  useLayoutEffect(() => { ref.current.style.height = "0"; ref.current.style.height = `${ref.current.scrollHeight}px`; });
  const keys = (e) => {
    const end = ref.current.selectionStart === ref.current.value.length;
    if (e.key === "Enter" || (e.key === "ArrowDown" && end)) { e.preventDefault(); onEnter(); }
  };
  return <textarea ref={ref} className="doc-title" rows={1} value={title} placeholder="Untitled" aria-label="Document title" readOnly={!!getState().readOnly} onInput={(e) => changeDoc(id, { title: e.currentTarget.value.replace(/\s*\n\s*/g, " ") })} onKeyDown={keys} />;
}

function Cover({ id, cover }) {
  const { crop, focalY = 0.5, assetId } = cover;
  const [ratio, setRatio] = useState(null);
  const shown = crop && ratio ? (crop.w * ratio) / crop.h : 3;
  const style = crop ? { width: `${100 / crop.w}%`, marginLeft: `${(-crop.x / crop.w) * 100}%`, transform: `translateY(${-crop.y * 100}%)`, height: "auto" } : { width: "100%", height: "100%", objectFit: "cover", objectPosition: `50% ${focalY * 100}%` };
  return <div className="cover" style={{ aspectRatio: String(shown) }}><img src={assetURL(assetId)} alt="" style={style} onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)} />{!getState().readOnly && <div className="cover-tools"><IconButton icon="pencil" label="Edit cover" onClick={() => cropCover(id)} /><IconButton icon="close" label="Remove cover" onClick={() => setCover(id, null)} /></div>}</div>;
}

function Breadcrumb({ id }) {
  const lib = useStore((s) => s.library), meta = lib.docs[id];
  if (meta.dailyDate) {
    return (
      <div className="pill crumbs">
        <button type="button" aria-label="Previous day" onClick={() => openDaily(addDays(meta.dailyDate, -1), { inPlace: true })}><Icon name="back" size={14} /></button>
        <button type="button" title="Open in Calendar" onClick={() => openView({ kind: "calendar", section: meta.dailyDate })}><Icon name="calendar" size={14} /> {dayLabel(meta.dailyDate, todayKey())}</button>
        <button type="button" aria-label="Next day" onClick={() => openDaily(addDays(meta.dailyDate, 1), { inPlace: true })}><Icon name="forward" size={14} /></button>
        {meta.dailyDate !== todayKey() && <button type="button" aria-label="Today’s note" title="Today’s note" onClick={() => openDaily(todayKey(), { inPlace: true })}><Icon name="today" size={14} /></button>}
      </div>
    );
  }
  const parents = [];
  for (let p = lib.docs[meta.parentDocId]; p && !parents.includes(p) && parents.length < 4; p = lib.docs[p.parentDocId]) parents.unshift(p);
  const folder = folderPath(lib, meta.folderId).at(-1);
  return (
    <div className="pill crumbs">
      <button type="button" title="Move to another folder" onClick={(e) => openMenu(e.currentTarget, moveItems(id))}><Icon name="folder" size={14} /> {folder?.name ?? "Unsorted"}</button>
      {parents.map((p) => <button key={p.id} type="button" onClick={() => openDoc(p.id)}><Icon name="chevronRight" size={12} /> {titleOf(p)}</button>)}
    </div>
  );
}

function TopBar({ id }) {
  const panel = useStore((s) => s.panel);
  const toggle = (name) => () => setState({ panel: panel === name ? null : name });
  const button = (name, icon, label) => <button type="button" title={label} aria-label={label} aria-pressed={panel === name} className={cx(panel === name && "on")} onClick={toggle(name)}><Icon name={icon} size={16} /></button>;
  return (
    <header className="topbar">
      <button type="button" className="pill round" aria-label="Back" title="Back (Ctrl+[)" onClick={goBack}><Icon name="back" size={16} /></button>
      <button type="button" className="pill round" aria-label="Insert" title="Insert a block" onClick={(e) => openMenu(e.currentTarget, insertMenu())}><Icon name="plus" size={16} /></button>
      <Breadcrumb id={id} />
      <span className="spacer" />
      <div className="pill"><button type="button" aria-pressed={panel === "share"} className={cx("text", panel === "share" && "on")} onClick={toggle("share")}><Icon name="share" size={15} /> Share</button></div>
      <div className="pill" data-tour="style">{button("format", "type", "Format")}{button("style", "brush", "Style (Ctrl+Shift+S)")}{button("info", "info", "Info")}</div>
    </header>
  );
}

/** Creates the editor for the document and replaces it when the content was changed elsewhere. */
function useEditor({ id, doc, look, mount, scroller }) {
  const [editor, setEditor] = useState(null);
  const [version, setVersion] = useState(0);
  const lookRef = useRef(look);
  lookRef.current = look;
  useLayoutEffect(() => {
    const kept = undoStates.get(id);
    const host = makeHost(id, { look: () => ({ accent: lookRef.current.accent, text: lookRef.current.textColor, page: lookRef.current.pageColor, plain: lookRef.current.plain }), scroller });
    const made = new DraftEditor({ mount: mount.current, content: getState().docs[id].content, look: getState().docs[id].appearance, host, saved: kept?.content === getState().docs[id].content ? kept.state : null });
    host.view = () => made.view;
    host.editor = () => made;
    const entry = { id, editor: made, dirty: false, content: getState().docs[id].content };
    setActiveEditor(entry);
    made.syncLook(getState().docs[id].appearance); // undo states can be older
    setEditor(made);
    return () => {
      if (entry.dirty) flushDocs();
      undoStates.delete(id);
      undoStates.set(id, { state: made.state, content: entry.content });
      if (undoStates.size > UNDO_KEPT) undoStates.delete(undoStates.keys().next().value);
      if (activeEditor() === entry) setActiveEditor(null);
      made.destroy();
      setState({ suggest: null, linkEditor: false });
    };
  }, [id, version]);
  useEffect(() => {
    const entry = activeEditor();
    if (entry?.id === id && !entry.dirty && entry.content !== doc.content) setVersion((v) => v + 1);
  }, [doc.content]);
  useEffect(() => { if (activeEditor()?.editor === editor) editor?.syncLook(doc.appearance); }, [doc.appearance]);
  useEffect(() => { editor?.redraw(); }, [editor, look.accent, look.textColor, look.pageColor, look.plain]);
  return editor;
}

function useFocusBlock(id, editor) {
  const target = useStore((s) => s.focusBlock);
  useEffect(() => {
    if (!editor || target?.docId !== id) return;
    const dom = editor.domOfBlock(target.blockId);
    setState({ focusBlock: null });
    if (!(dom instanceof Element)) return;
    dom.scrollIntoView({ block: "center" });
    dom.classList.add("flash");
    setTimeout(() => dom.classList.remove("flash"), FLASH_MS);
    if (!getState().readOnly) { editor.putCursorIn(target.blockId); editor.view.focus(); }
  }, [editor, target]);
}

const contrastQuery = matchMedia("(prefers-contrast: more)");
/** Whether the system asks for more contrast, followed while the page is open. */
function useMoreContrast() {
  const [more, setMore] = useState(contrastQuery.matches);
  useEffect(() => { const change = () => setMore(contrastQuery.matches); change(); contrastQuery.addEventListener("change", change); return () => contrastQuery.removeEventListener("change", change); }, []);
  return more;
}

function Page({ id, doc }) {
  const settings = useSettings(), dark = useStore((s) => s.dark), userStyles = useStore((s) => s.library.userStyles), panel = useStore((s) => s.panel);
  const plain = useMoreContrast() && settings.simplifyEffectsWithIncreaseContrast;
  const look = useMemo(() => ({ ...styleForDisplay(doc.appearance, { dark: dark && settings.paperFollowsAppearance, userStyles }), plain }), [plain, doc.appearance, dark, settings.paperFollowsAppearance, userStyles]);
  const mount = useRef(null), scroller = useRef(null);
  const editor = useEditor({ id, doc, look, mount, scroller: () => scroller.current });
  useFocusBlock(id, editor);
  useLayoutEffect(() => {
    if (!editor) return;
    if (scrolls.has(id)) scroller.current.scrollTop = scrolls.get(id);
    if (!doc.title && editor.state.doc.textContent === "" && editor.state.doc.childCount <= 1) scroller.current.querySelector(".doc-title").focus();
  }, [editor]);
  const PanelView = PANELS[panel];
  const pageDark = dark || styleIsDark(look.pageColor);
  const clickBelow = (e) => { if (editor && (e.target.classList.contains("page") || e.target.classList.contains("page-end"))) { e.preventDefault(); editor.focus("end"); } };
  return (
    <div className={cx("doc", PanelView && "with-panel")} style={pageVars(look, pageDark)}>
      <Backdrop backdrop={look.backdrop} />
      <div className="doc-scroll" ref={scroller} onScroll={(e) => scrolls.set(id, e.currentTarget.scrollTop)}>
        <article className={cx(pageClass(look, settings), plain && "plain")} onMouseDown={clickBelow}>
          {doc.appearance.cover?.assetId && <Cover id={id} cover={doc.appearance.cover} />}
          <div className="page-body">
            <Title id={id} title={doc.title} onEnter={() => editor?.focus("start")} />
            <div className="title-rule" />
            <div className="editor" ref={mount} />
            <div className="page-end" />
          </div>
        </article>
      </div>
      <TopBar id={id} />
      {editor && !getState().readOnly && <><BlockHandle editor={editor} /><SelectionToolbar editor={editor} look={look} /><SuggestMenu editor={editor} docId={id} /><TableBar editor={editor} /><ImageBar editor={editor} /><BlockBar editor={editor} /></>}
      {PanelView && <div className="panel" role="complementary"><PanelView id={id} doc={doc} editor={editor} look={look} close={() => setState({ panel: null })} /></div>}
    </div>
  );
}
const styleIsDark = (hex) => Number.parseInt(hex.slice(1, 3), 16) * 0.3 + Number.parseInt(hex.slice(3, 5), 16) * 0.59 + Number.parseInt(hex.slice(5, 7), 16) * 0.11 < 110;

/** The tab of a note that is in Recently Deleted, or whose file is gone (RootView.swift). */
function MissingDocument({ id }) {
  const meta = useStore((s) => s.library.docs[id]), deleted = meta?.deletedAt != null;
  return (
    <div className="empty-state">
      <Icon name={deleted ? "trash" : "doc"} size={28} />
      <h2>{deleted ? `“${titleOf(meta)}” is in Recently Deleted` : "This note isn't available"}</h2>
      <p>{deleted ? "Restore it to keep working, or close this tab." : "It may have been deleted permanently or its file can't be read."}</p>
      <div className="buttons">{deleted && <button type="button" className="button primary" onClick={() => restoreDoc(id)}>Restore</button>}<button type="button" className="button" onClick={() => closeTab()}>Close Tab</button></div>
    </div>
  );
}

export function DocScreen({ id }) {
  const doc = useStore((s) => s.docs[id]), deleted = useStore((s) => s.library.docs[id]?.deletedAt != null), [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!doc && !deleted) ensureDoc(id).then((d) => setMissing(!d)).catch((e) => { console.error(e); setMissing(true); });
  }, [id, deleted]);
  if (deleted || missing) return <MissingDocument id={id} />;
  return doc ? <Page id={id} doc={doc} /> : null;
}
