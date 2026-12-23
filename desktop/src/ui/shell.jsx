// The window: rail on the left, tab strip with window controls, and the active tab's screen.
import { isDark } from "../core/color.js";
import { findBlock } from "../core/blocks.js";
import { collectionOf } from "../core/collections.js";
import { titleOf } from "../core/library.js";
import { styleForDisplay } from "../core/styles.js";
import { getState, setState, useStore } from "./store.js";
import { attempt, openMenu } from "./actions/feedback.js";
import { createDoc } from "./actions/library.js";
import { activateTab, activeView, closeOtherTabs, closeTab, moveTab } from "./actions/tabs.js";
import { shellStyle } from "./theme.js";
import { Icon } from "./icons.jsx";
import { cx, IconButton } from "./widgets.jsx";
import { setSettings } from "./actions/save.js";
import { LibraryRail } from "./rail.jsx";
import { DocRail } from "./docrail.jsx";
import { SettingsRail, SettingsScreen } from "./views/settings.jsx";
import { DocScreen } from "./views/document.jsx";
import { LibraryScreen } from "./views/library.jsx";
import { CollectionScreen } from "./views/collection.jsx";
import { CalendarScreen, TagScreen, TasksScreen } from "./views/planner.jsx";
import { Assistant } from "./assistant.jsx";
import { AssistantWindow } from "./assistantwindow.jsx";
import { toggleAssistant } from "./actions/assistant.js";
import { Overlays } from "./overlays.jsx";
import { CrashCard } from "./startup.jsx";
import { TourLayer } from "./tour.jsx";
import { openAppMenu } from "./actions/appmenu.js";

const VIEW_NAMES = { all: "All Docs", unsorted: "Unsorted", starred: "Starred", trash: "Recently Deleted", settings: "Settings", tasks: "Tasks", calendar: "Calendar", shared: "Shared with Me" };
const VIEW_ICONS = { all: "home", unsorted: "inbox", starred: "star", trash: "trash", settings: "settings", tasks: "tasks", calendar: "calendar", folder: "folder", tag: "hash", doc: "doc", collection: "collection", shared: "shared" };

export function viewTitle(lib, view) {
  if (view.kind === "doc") return titleOf(lib.docs[view.docId]);
  if (view.kind === "folder") return lib.folders.find((f) => f.id === view.folderId)?.name ?? "Folder";
  if (view.kind === "collection") { const doc = getState().docs[view.docId]; return collectionOf(doc && findBlock(doc.content, view.section))?.name || "Collection"; }
  return view.kind === "tag" ? view.tag : VIEW_NAMES[view.kind] ?? "Draft";
}
export const viewIcon = (view) => VIEW_ICONS[view.kind] ?? "doc";
export const railHidden = (s) => s.focusMode || s.library.settings.railCollapsed || innerWidth < 820;
export function toggleRail() {
  if (innerWidth < 820) setState((s) => ({ railOpen: !s.railOpen, focusMode: false }));
  else if (getState().focusMode) setState({ focusMode: false });
  else setSettings({ railCollapsed: !getState().library.settings.railCollapsed });
}

/** Mac-style controls at the left, as in Draft for macOS. */
export function WindowControls() {
  const { focused, maximized } = useStore((s) => s.window);
  const act = (name) => () => attempt("Window", () => window.draft.windowAction(name));
  return (
    <div className={cx("lights", !focused && "dim")}>
      <button type="button" className="red" aria-label="Close" title="Close" onClick={act("close")}><Icon name="close" size={8} stroke={3} /></button>
      <button type="button" className="amber" aria-label="Minimize" title="Minimize" onClick={act("minimize")}><Icon name="minus" size={8} stroke={3} /></button>
      <button type="button" className="green" aria-label={maximized ? "Restore" : "Maximize"} title={maximized ? "Restore" : "Maximize"} onClick={act("maximize")}><Icon name="updown" size={8} stroke={3} /></button>
    </div>
  );
}

function Tab({ tab, home, active, title }) {
  const drag = { draggable: !home, onDragStart: (e) => { e.dataTransfer.setData("application/x-draft-tab", tab.id); e.dataTransfer.effectAllowed = "move"; } };
  const menu = (e) => openMenu(e, [{ label: "Close Tab", icon: "close", disabled: home, hint: "Ctrl+W", run: () => closeTab(tab.id) }, { label: "Close Other Tabs", run: () => closeOtherTabs(tab.id) }]);
  const drop = (e) => { const id = e.dataTransfer.getData("application/x-draft-tab"); if (id && id !== tab.id) { e.preventDefault(); moveTab(id, tab.id); } };
  return (
    <div role="tab" tabIndex={0} aria-selected={active} title={title} className={cx("tab", active && "active", home && !active && "home")} {...drag} onClick={() => activateTab(tab.id)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && activateTab(tab.id)}
      onAuxClick={(e) => e.button === 1 && !home && closeTab(tab.id)} onContextMenu={menu} onDragOver={(e) => e.dataTransfer.types.includes("application/x-draft-tab") && e.preventDefault()} onDrop={drop}>
      {active && !home && <button type="button" className="tab-close" aria-label="Close tab" onClick={(e) => { e.stopPropagation(); closeTab(tab.id); }}><Icon name="close" size={12} stroke={2.2} /></button>}
      <Icon name={home ? "home" : viewIcon(tab.view)} size={14} />
      {(active || !home) && <span>{title}</span>}
    </div>
  );
}

function TabStrip({ hidden }) {
  const lib = useStore((s) => s.library), assistant = useStore((s) => s.assistant.open);
  return (
    <div className="tabstrip">
      {hidden && <><WindowControls /><IconButton icon="sidebar" label="Show sidebar (Ctrl+\)" onClick={toggleRail} /></>}
      <div className="tabs" role="tablist">
        {lib.tabs.map((t, i) => <Tab key={t.id} tab={t} home={i === 0} active={t.id === lib.activeTabId} title={viewTitle(lib, t.view)} />)}
        <IconButton icon="plus" label="New document (Ctrl+N)" data-tour="new-note" onClick={() => createDoc()} />
      </div>
      <div className="drag" onDblClick={() => window.draft.windowAction("maximize")} />
      <IconButton icon="menu" label="Menu (F10)" data-app-menu="" onClick={(e) => openAppMenu(e.currentTarget)} />
      <IconButton icon="effects" label="Assistant (Ctrl+J)" data-tour="assistant" active={assistant} aria-pressed={assistant} onClick={toggleAssistant} />
    </div>
  );
}

function Screen({ view }) {
  switch (view.kind) {
    case "doc": return <DocScreen key={view.docId} id={view.docId} />;
    case "settings": return <SettingsScreen />;
    case "tasks": return <TasksScreen />;
    case "calendar": return <CalendarScreen key={view.section ?? ""} day={view.section} />;
    case "collection": return <CollectionScreen key={`${view.docId}:${view.section}`} docId={view.docId} blockId={view.section} />;
    case "tag": return <TagScreen key={view.tag} tag={view.tag} />;
    default: return <LibraryScreen key={`${view.kind}:${view.folderId ?? ""}`} view={view} />;
  }
}

function Rail({ view }) {
  const folders = useStore((s) => s.railShowsFolders); // a document tab can show the library rail instead
  if (view.kind === "settings") return <SettingsRail />;
  return view.kind === "doc" && !folders ? <DocRail id={view.docId} /> : <LibraryRail view={view} />;
}

export function App() {
  const lib = useStore((s) => s.library), dark = useStore((s) => s.dark), readOnly = useStore((s) => s.readOnly), railOpen = useStore((s) => s.railOpen);
  useStore((s) => `${s.focusMode}`);
  const width = useStore((s) => s.width), assistantOpen = useStore((s) => s.assistant.open);
  const view = activeView(lib);
  const doc = useStore((s) => (view.kind === "doc" ? s.docs[view.docId] : null));
  const hidden = railHidden(getState());
  const tint = doc && lib.settings.useDocStyleForApp ? styleForDisplay(doc.appearance, { dark: dark && lib.settings.paperFollowsAppearance, userStyles: lib.userStyles }).shellTint : null;
  const railWidth = Math.min(272, Math.max(236, (width ?? innerWidth) * 0.19));
  return (
    <div className={cx("window", hidden && "no-rail", tint && isDark(tint) && "tint-dark", lib.settings.reduceMotion && "still")} style={{ ...shellStyle(dark, tint), "--rail-width": `${railWidth}px` }}>
      {(!hidden || railOpen) && <aside className={cx("rail", hidden && "floating")}><Rail view={view} /></aside>}
      {railOpen && <div className="rail-shade" onClick={() => setState({ railOpen: false })} />}
      <main className="main">
        <TabStrip hidden={hidden} />
        {readOnly && <div className="banner" role="status"><Icon name="info" size={14} /> {readOnly}</div>}
        <CrashCard />
        <section className="screen"><Screen view={view} /></section>
      </main>
      {assistantOpen && (lib.settings.assistantPinned ? <Assistant /> : <AssistantWindow />)}
      <Overlays />
      <TourLayer />
    </div>
  );
}
