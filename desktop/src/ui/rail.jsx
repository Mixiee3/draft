// The library sidebar: Space, views, starred notes, the folder tree and tags.
import { childFolders, docsInView, liveDocs, sortDocs, titleOf } from "../core/library.js";
import { tagColor } from "../core/tags.js";
import { allTasks, tagCounts, taskBucket } from "../core/vaultindex.js";
import { useStore, setState } from "./store.js";
import { attempt, openMenu } from "./actions/feedback.js";
import * as A from "./actions/library.js";
import { exportMarkdown } from "./actions/export.js";
import { openDoc, openDocFrom, openFromRail, openView } from "./actions/tabs.js";
import { docMenu, folderMenu } from "./menus.js";
import { Icon } from "./icons.jsx";
import { cx, IconButton, px } from "./widgets.jsx";
import { toggleFocus } from "./actions/appmenu.js";
import { showSettings } from "./views/settings-parts.jsx";
import { toggleRail, WindowControls } from "./shell.jsx";

export function RailTop({ children }) {
  return <div className="rail-top"><WindowControls /><div className="drag" />{children}<IconButton icon="sidebar" label="Hide sidebar (Ctrl+\)" onClick={toggleRail} /></div>;
}

export function Row({ icon, iconColor, label, hint, active, depth = 0, trailing, onOpen, ...rest }) {
  return (
    <div role="button" tabIndex={0} className={cx("row", active && "active")} style={{ paddingLeft: px(10 + depth * 14) }} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && onOpen(e)} {...rest}>
      <Icon name={icon} size={15} style={iconColor ? { color: iconColor } : undefined} /><span className="label">{label}</span>{hint && <span className="hint">{hint}</span>}{trailing}
    </div>
  );
}

/** Beside a document the sidebar shows its outline or the folders (RailView.swift). */
export function RailChoice() {
  const folders = useStore((s) => s.railShowsFolders);
  const show = (railShowsFolders) => () => setState({ railShowsFolders });
  return <IconButton icon={folders ? "folder" : "toc"} label="Choose what the sidebar shows" onClick={(e) => openMenu(e.currentTarget, [{ label: "Document", checked: !folders, run: show(false) }, { label: "Folders", checked: folders, run: show(true) }, "-", { label: "Focus Mode", icon: "cursor", hint: "Ctrl+Shift+F", run: toggleFocus }])} />;
}

const DOC_MIME = "application/x-draft-doc";
export const dragDoc = (id) => ({ draggable: true, onDragStart: (e) => { e.dataTransfer.setData(DOC_MIME, id); e.dataTransfer.effectAllowed = "move"; } });
const dropDoc = (folderId) => ({
  onDragOver: (e) => { if (e.dataTransfer.types.includes(DOC_MIME)) { e.preventDefault(); e.currentTarget.classList.add("drop"); } },
  onDragLeave: (e) => e.currentTarget.classList.remove("drop"),
  onDrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove("drop"); const id = e.dataTransfer.getData(DOC_MIME); if (id) A.moveDoc(id, folderId); },
});

const DocRow = ({ meta, depth, active }) => (
  <Row icon="doc" label={titleOf(meta)} depth={depth} active={active} onOpen={(e) => openDocFrom(e, meta.id)} onAuxClick={(e) => e.button === 1 && openDoc(meta.id, null, { background: true })} onContextMenu={(e) => openMenu(e, docMenu(meta.id))} {...dragDoc(meta.id)} />
);

function FolderRow({ lib, folder, view, depth }) {
  const open = lib.expandedFolders.includes(folder.id);
  const active = view.kind === "folder" && view.folderId === folder.id;
  const docs = open ? sortDocs(docsInView(lib, { kind: "folder", folderId: folder.id }), { key: "name", dir: "asc" }) : [];
  const toggle = <button type="button" className="twist" aria-label={open ? "Collapse folder" : "Expand folder"} aria-expanded={open} onClick={(e) => { e.stopPropagation(); A.toggleFolder(folder.id); }}><Icon name={open ? "chevronDown" : "chevronRight"} size={13} /></button>;
  return (
    <>
      <Row icon={open ? "folderOpen" : "folder"} iconColor={folder.color} label={folder.name} depth={depth} active={active} trailing={toggle} onOpen={() => openFromRail({ kind: "folder", folderId: folder.id })} onContextMenu={(e) => openMenu(e, folderMenu(folder))} {...dropDoc(folder.id)} />
      {open && childFolders(lib, folder.id).map((f) => <FolderRow key={f.id} lib={lib} folder={f} view={view} depth={depth + 1} />)}
      {docs.map((m) => <DocRow key={m.id} meta={m} depth={depth + 1} active={view.docId === m.id} />)}
    </>
  );
}

const Heading = ({ title, children }) => <div className="rail-heading"><span>{title}</span>{children}</div>;

function Starred({ lib, view }) {
  const docs = sortDocs(docsInView(lib, { kind: "starred" }), { key: "name", dir: "asc" });
  return <><Heading title="Starred" />{docs.length ? docs.map((m) => <DocRow key={m.id} meta={m} active={view.docId === m.id} />) : <p className="rail-empty">Star documents to keep them close</p>}</>;
}
function Folders({ lib, view }) {
  return (
    <>
      <Heading title="Folders"><IconButton icon="plus" label="New folder (Ctrl+Shift+N)" onClick={() => A.createFolder()} /></Heading>
      <Row icon="inbox" label="Unsorted" active={view.kind === "unsorted"} onOpen={() => openFromRail({ kind: "unsorted" })} {...dropDoc(null)} />
      {childFolders(lib).map((f) => <FolderRow key={f.id} lib={lib} folder={f} view={view} depth={0} />)}
    </>
  );
}
function Tags({ lib, view, tags }) {
  return <><Heading title="Tags" />{tags.length ? tags.map((t) => <Row key={t.tag} icon="hash" iconColor={tagColor(t.tag, lib.settings)} label={t.tag} hint={t.count} active={view.kind === "tag" && view.tag.toLowerCase() === t.tag.toLowerCase()} onOpen={() => openFromRail({ kind: "tag", tag: t.tag })} />) : <p className="rail-empty">Type # and a word in any document</p>}</>;
}

function spaceMenu(lib) {
  return [...lib.spaces.map((s) => ({ label: s.id === lib.space.id ? lib.space.name : s.name, checked: s.id === lib.space.id, run: () => A.switchSpace(s.id) })), "-", { label: "Rename Space…", icon: "pencil", run: A.renameSpace }, { label: "New Space…", icon: "plus", run: A.createSpace }, { label: "Space Settings…", icon: "settings", run: () => showSettings("space") }];
}

export function LibraryRail({ view }) {
  const sync = useStore((x) => x.sync);
  const lib = useStore((s) => s.library), index = useStore((s) => s.index);
  const live = new Set(liveDocs(lib).map((m) => m.id));
  const tags = tagCounts(index, live);
  const today = A.todayKey();
  const due = allTasks(index, live).filter(({ task }) => ["today", "overdue"].includes(taskBucket(task, today))).length;
  const hidden = new Set(lib.settings.sidebarHidden);
  const sections = { starred: <Starred key="s" lib={lib} view={view} />, folders: <Folders key="f" lib={lib} view={view} />, tags: <Tags key="t" lib={lib} view={view} tags={tags} /> };
  return (
    <>
      <RailTop>{view.kind === "doc" && <RailChoice />}</RailTop>
      <button type="button" className="space" onClick={(e) => openMenu(e.currentTarget, spaceMenu(lib))}><span className="space-badge">{lib.space.name.slice(0, 1).toUpperCase()}</span><b>{lib.space.name}</b><Icon name="updown" size={12} /></button>
      <nav className="rail-scroll">
        <Row icon="allDocs" label="All Docs" active={view.kind === "all"} onOpen={() => openFromRail({ kind: "all" })} />
        <Row icon="search" label="Quick Open" hint="Ctrl O" onOpen={() => setState({ overlay: { kind: "quickOpen" } })} />
        {!hidden.has("today") && <Row icon="today" label="Today" hint="Ctrl ⇧ D" active={view.kind === "doc" && lib.docs[view.docId]?.dailyDate === today} onOpen={() => A.openDaily()} />}
        {!hidden.has("calendar") && <Row icon="calendar" label="Calendar" active={view.kind === "calendar"} onOpen={() => openFromRail({ kind: "calendar" })} />}
        {!hidden.has("tasks") && <Row icon="tasks" label="Tasks" hint={due || null} active={view.kind === "tasks"} onOpen={() => openFromRail({ kind: "tasks" })} />}
        {lib.settings.sidebarOrder.filter((s) => !hidden.has(s)).map((s) => sections[s])}
        <div className="rail-gap" />
        {!hidden.has("shared") && <Row icon="shared" label="Shared with Me" active={view.kind === "shared"} onOpen={() => openFromRail({ kind: "shared" })} />}
        {!hidden.has("trash") && <Row icon="trash" label="Recently Deleted" active={view.kind === "trash"} onOpen={() => openFromRail({ kind: "trash" })} />}
      </nav>
      <div className="storage"><b><Icon name={sync.on ? "sync" : "drive"} size={14} /> {!sync.on ? "Stored on this computer" : sync.error ? "Sync stopped" : sync.busy ? "Syncing…" : "Synced"}</b><p>{live.size} document{live.size === 1 ? "" : "s"} · plain files you own. No account, no cloud.</p><button type="button" onClick={() => attempt("Could not open the folder", () => window.draft.revealVault())}>Show in Files</button></div>
      <div className="rail-foot">
        <IconButton icon="settings" label="Settings (Ctrl+,)" onClick={() => openView({ kind: "settings" })} />
        <IconButton icon="share" label="Export everything as Markdown" onClick={() => exportMarkdown([...live], "Draft export", true)} />
        <IconButton icon="folder" label="Show the vault folder" onClick={() => attempt("Could not open the folder", () => window.draft.revealVault())} />
      </div>
    </>
  );
}
