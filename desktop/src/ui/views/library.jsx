// All Docs, folders, Starred, Unsorted and Recently Deleted as a gallery, grid or list, with search.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { relativeTime } from "../../core/days.js";
import { childFolders, dateGroups, docsInView, folderPath, liveDocs, sortDocs, titleOf, TRASH_DAYS } from "../../core/library.js";
import { chooseImport } from "../actions/import.js";
import { isEmptyQuery, parseQuery, QueryError, search } from "../../core/search.js";
import { styleForDisplay } from "../../core/styles.js";
import { getState, setState, useStore } from "../store.js";
import { attempt, openMenu } from "../actions/feedback.js";
import * as A from "../actions/library.js";
import { exportMarkdown, exportSite } from "../actions/export.js";
import { setSettings } from "../actions/save.js";
import { exportAll } from "../actions/appmenu.js";
import { goBack, openDocFrom, openDoc, openView } from "../actions/tabs.js";
import { docMenu, folderMenu } from "../menus.js";
import { dragDoc } from "../rail.jsx";
import { viewTitle } from "../shell.jsx";
import { Icon } from "../icons.jsx";
import { showSettings } from "./settings-parts.jsx";
import { cx, IconButton, px, Segmented } from "../widgets.jsx";

const LAYOUTS = [{ id: "gallery", icon: "gallery", title: "Gallery" }, { id: "grid", icon: "grid", title: "Grid" }, { id: "list", icon: "listView", title: "List" }];
const SORTS = [["updatedAt", "Last Updated"], ["viewedAt", "Last Viewed"], ["createdAt", "Created"], ["name", "Name"]];
const PAGE_SIZE = 120, SEARCH_DELAY = 120;

function sortMenu({ key, dir }) {
  const set = (sort) => () => setSettings({ sort: { ...getState().library.settings.sort, ...sort } });
  return [...SORTS.map(([k, label]) => ({ label, checked: key === k, run: set({ key: k, dir: k === "name" ? "asc" : "desc" }) })), "-", { label: "Ascending", checked: dir === "asc", run: set({ dir: "asc" }) }, { label: "Descending", checked: dir === "desc", run: set({ dir: "desc" }) }];
}

const opens = (id) => ({ onClick: (e) => openDocFrom(e, id), onAuxClick: (e) => e.button === 1 && openDoc(id, null, { background: true }), onContextMenu: (e) => openMenu(e, docMenu(id)), onKeyDown: (e) => e.key === "Enter" && openDoc(id), role: "button", tabIndex: 0, ...dragDoc(id) });
function look(meta, dark) {
  const { userStyles, settings } = getState().library;
  return styleForDisplay({ styleId: meta.styleId, overrides: {} }, { dark: dark && settings.paperFollowsAppearance, userStyles });
}

function Card({ meta, small }) {
  const dark = useStore((s) => s.dark), t = look(meta, dark);
  const height = small ? undefined : px(Math.min(380, Math.max(200, 240 + meta.excerpt.length * 0.35)));
  return (
    <article className={cx("card", `font-${t.font}`, small && "small")} style={{ "--tint": meta.tint, background: t.pageColor, color: t.textColor, height }} title={titleOf(meta)} {...opens(meta.id)}>
      <h3>{titleOf(meta)}{meta.starred && <Icon name="star" size={12} />}</h3><p>{meta.excerpt || "Empty document"}</p>
    </article>
  );
}
function ListRow({ meta }) {
  return <div className="list-row" {...opens(meta.id)}><span className="doc-thumb" style={{ background: meta.tint }}><span><i /><i /><i /></span></span><b>{titleOf(meta)}{meta.starred && <Icon name="star" size={11} />}</b><span>{relativeTime(meta.viewedAt)}</span><span>{relativeTime(meta.updatedAt)}</span><span>{relativeTime(meta.createdAt)}</span></div>;
}

/** Long libraries draw in pages as the end scrolls into view. */
function useMore(total) {
  const [shown, setShown] = useState(PAGE_SIZE), end = useRef(null);
  useEffect(() => {
    if (!end.current) return undefined;
    const watch = new IntersectionObserver(([e]) => { if (e.isIntersecting) setShown((n) => n + PAGE_SIZE); }, { rootMargin: "600px" });
    watch.observe(end.current);
    return () => watch.disconnect();
  }, [shown, total]);
  return [shown, shown < total ? <div ref={end} style={{ height: "1px" }} /> : null];
}

function Documents({ docs, layout, sort }) {
  const [shown, more] = useMore(docs.length);
  const groups = dateGroups(docs.slice(0, shown), sort.key);
  return (
    <>
      {layout === "list" && <div className="list-row head"><span /><b>Name</b><span>Last Viewed</span><span>Updated</span><span>Created</span></div>}
      {groups.map((g) => (
        <section key={g.title ?? "all"}>
          {g.title && <h2 className="group-title">{g.title}</h2>}
          <div className={layout}>{g.docs.map((m) => (layout === "list" ? <ListRow key={m.id} meta={m} /> : <Card key={m.id} meta={m} small={layout === "grid"} />))}</div>
        </section>
      ))}
      {more}
    </>
  );
}

function Snippet({ snippet, match }) {
  return match ? <p>{snippet.slice(0, match.from)}<mark>{snippet.slice(match.from, match.to)}</mark>{snippet.slice(match.to)}</p> : <p>{snippet}</p>;
}
function Results({ text, regex, docs }) {
  const index = useStore((s) => s.index), lib = useStore((s) => s.library);
  const { hits, error } = useMemo(() => {
    try { return { hits: search(parseQuery(text, { regex }), docs, { index }) }; } catch (e) { if (e instanceof QueryError) return { error: e.message, hits: [] }; throw e; }
  }, [text, regex, docs, index]);
  if (error || !hits.length) return <div className="empty-state"><Icon name="search" size={28} /><h2>No matches</h2><p>{error ? `${error.replace(/[.\s]+$/, "")}. Check the brackets and escapes, or turn off .* to search for the words.` : `No documents match “${text}”.`}</p></div>;
  return <div className="results">{hits.slice(0, PAGE_SIZE).map((h) => <div key={h.meta.id} className="result" {...opens(h.meta.id)}><b>{titleOf(h.meta)}</b><Snippet {...h} /><small>{folderPath(lib, h.meta.folderId).at(-1)?.name ?? "Unsorted"} · {relativeTime(h.meta.updatedAt)}{h.count > 1 ? ` · ${h.count} matches` : ""}</small></div>)}</div>;
}

function SearchField({ text, regex, close }) {
  const [value, setValue] = useState(text), ref = useRef(null), timer = useRef(0);
  useEffect(() => { ref.current.focus(); return () => clearTimeout(timer.current); }, []);
  const type = (v) => { setValue(v); clearTimeout(timer.current); timer.current = setTimeout(() => setState({ search: v }), SEARCH_DELAY); };
  return <div className="field search"><Icon name="search" size={14} /><input ref={ref} value={value} placeholder="Search documents" aria-label="Search documents" onInput={(e) => type(e.currentTarget.value)} onKeyDown={(e) => e.key === "Escape" && close()} /><button type="button" title="Use a regular expression" aria-pressed={regex} className={cx("regex", regex && "on")} onClick={() => setState({ searchRegex: !regex })}>.*</button><IconButton icon="close" size={13} label="Close search" onClick={close} /></div>;
}

const SHARED = "Draft is local-first: nothing is shared with you yet. Sharing and collaboration are planned for v2.0, after sync (v1.x).";
const EMPTY = {
  trash: ["trash", "Nothing here", `Deleted documents stay for ${TRASH_DAYS} days.`], starred: ["star", "No starred documents", "Star a document to keep it close."], shared: ["shared", "Nothing shared", SHARED],
  unsorted: ["doc", "No documents yet", "Any documents you haven't moved into a folder will appear here."], folder: ["folder", "No documents yet", "This folder is empty. Press Ctrl+N to write something here."],
  default: ["doc", "No documents yet", "No documents yet. Press Ctrl+N to start writing."],
};
function EmptyView({ kind }) {
  const [icon, title, text] = EMPTY[kind] ?? EMPTY.default;
  return <div className="empty-state"><Icon name={icon} size={28} /><h2>{title}</h2><p>{text}</p></div>;
}

export const openSearch = () => setState({ searchOpen: true });
export function LibraryScreen({ view }) {
  const lib = useStore((s) => s.library), text = useStore((s) => s.search), regex = useStore((s) => s.searchRegex), searching = useStore((s) => !!s.searchOpen);
  const { libraryView: layout, sort } = lib.settings, trash = view.kind === "trash", plain = trash || view.kind === "shared", home = lib.activeTabId === lib.tabs[0].id;
  const docs = useMemo(() => sortDocs(docsInView(lib, view), sort), [lib.docs, lib.settings, lib.space, lib.folders, view.kind, view.folderId]);
  const folders = view.kind === "folder" ? childFolders(lib, view.folderId) : [];
  const all = useMemo(() => (view.kind === "all" ? liveDocs(lib) : docs), [docs, view.kind]);
  let query = null;
  try { query = !isEmptyQuery(parseQuery(text, { regex })); } catch { query = true; } // the results show the error
  useEffect(() => () => setState({ search: "", searchOpen: false }), []);
  const folder = lib.folders.find((f) => f.id === view.folderId);
  const more = [
    ...(folder ? [...folderMenu(folder).slice(1), "-"] : []), { label: "New from Template…", icon: "template", hint: "Ctrl+Alt+N", run: () => setState({ overlay: { kind: "templates" } }) }, { label: "New Folder", icon: "folderPlus", hint: "Ctrl+Shift+N", run: () => A.createFolder() }, "-", { label: "Export All as Markdown…", icon: "markdown", run: exportAll }, { label: "Import…", icon: "upload", hint: "Ctrl+Shift+I", run: chooseImport },
    { label: "Export These as Markdown…", icon: "markdown", disabled: !docs.length || trash, run: () => exportMarkdown(docs.map((m) => m.id), viewTitle(lib, view), true) },
    { label: "Export These as a Website…", icon: "globe", disabled: !docs.length || trash, run: () => exportSite(docs.map((m) => m.id), viewTitle(lib, view)) },
    "-", { label: "Show Data Folder in Files", icon: "drive", run: () => attempt("Could not open the folder", () => window.draft.revealVault()) }, { label: "Stats", icon: "stats", run: () => showSettings("stats") },
    ...(trash ? ["-", { label: "Delete All Permanently…", icon: "trash", danger: true, disabled: !docs.length, run: A.emptyTrash }] : []),
  ];
  return (
    <div className="library">
      <header className="lib-head">
        {!home && <IconButton icon="back" label="Back (Ctrl+[)" className="round" onClick={goBack} />}
        {!plain && <IconButton icon="plus" label="New document (Ctrl+N)" className="round" onClick={() => A.createDoc()} />}
        <h1>{viewTitle(lib, view)}</h1><span className="spacer" />
        {searching && <SearchField text={text} regex={regex} close={() => setState({ searchOpen: false, search: "" })} />}
        {!plain && <><Segmented label="Layout" value={layout} options={LAYOUTS} onChange={(libraryView) => setSettings({ libraryView })} />
        <IconButton icon="sort" label="Sort" onClick={(e) => openMenu(e.currentTarget, sortMenu(sort))} /></>}<IconButton icon="more" label="More" onClick={(e) => openMenu(e.currentTarget, more)} />
        {!searching && <IconButton icon="search" label="Search (Ctrl+F)" onClick={openSearch} />}
      </header>
      <div className="lib-scroll">
        {query ? <Results text={text} regex={regex} docs={all} /> : (
          <>
            {folders.length > 0 && <div className="folder-chips">{folders.map((f) => <button key={f.id} type="button" onClick={() => openView({ kind: "folder", folderId: f.id })} onContextMenu={(e) => openMenu(e, folderMenu(f))}><Icon name="folder" size={15} style={{ color: f.color }} /> {f.name}</button>)}</div>}
            {docs.length ? <Documents docs={docs} layout={layout} sort={sort} /> : !folders.length && <EmptyView kind={view.kind} />}
          </>
        )}
      </div>
    </div>
  );
}
