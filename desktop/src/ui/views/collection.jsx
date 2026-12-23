// A collection in its own screen: table, gallery and board views over items that are pages (Collections.swift).
import { useEffect, useMemo, useState } from "preact/hooks";
import * as C from "../../core/collections.js";
import { findBlock } from "../../core/blocks.js";
import { isDark } from "../../core/color.js";
import { useStore } from "../store.js";
import { openMenu } from "../actions/feedback.js";
import * as A from "../actions/collections.js";
import { ensureDoc } from "../actions/save.js";
import { goBack, openDoc, openDocFrom } from "../actions/tabs.js";
import { FieldsEditor, FilterEditor } from "./collection-editors.jsx";
import { Cell, NameCell } from "./collection-cells.jsx";
import { Icon } from "../icons.jsx";
import { CommitInput, cx, IconButton, Popover, Segmented } from "../widgets.jsx";

const VIEW_ICONS = { table: "table", gallery: "gallery", kanban: "board" };
const VIEW_LABELS = { table: "Table", gallery: "Gallery", kanban: "Board" };
const GROUPABLE = ["select", "multiSelect", "checkbox"];
const CALC_LABELS = { count: "Count", empty: "Empty", filled: "Filled", sum: "Sum", average: "Average", min: "Min", max: "Max", checked: "Checked" };

const deleteMenu = (ref, item) => (e) => openMenu(e, [{ label: "Open", icon: "doc", run: () => openDoc(item.docId) }, { label: "Delete Item", icon: "trash", danger: true, run: () => A.deleteItem(ref, item.id) }]);

/* ---------- Table ---------- */

function CalcCell({ data, view, field, rows, update }) {
  const kind = view.calc?.[field.id];
  const set = (k) => () => update({ calc: Object.fromEntries(Object.entries({ ...view.calc, [field.id]: k }).filter(([, v]) => v)) });
  const menu = [...C.CALCULATIONS.map((k) => ({ label: CALC_LABELS[k], checked: k === kind, run: set(k) })), ...(kind ? ["-", { label: "None", run: set(null) }] : [])];
  return <td><button type="button" aria-label={`Calculation for ${field.name}`} onClick={(e) => openMenu(e.currentTarget, menu)}>{kind ? `${CALC_LABELS[kind]} ${C.calculate(data, kind, field.id, rows, A.pageTitle)}` : "Calculate"}</button></td>;
}
function TableView({ data, view, cref, rows, update }) {
  const fields = C.visibleFields(data, view);
  return (
    <div className="c-table">
      <table>
        <thead><tr><th className="c-name">Name</th>{fields.map((f) => <th key={f.id}>{f.name}</th>)}</tr></thead>
        <tbody>{rows.map((it) => <tr key={it.id} onContextMenu={deleteMenu(cref, it)}><NameCell cref={cref} item={it} />{fields.map((f) => <Cell key={f.id} cref={cref} data={data} field={f} item={it} />)}</tr>)}</tbody>
        <tfoot><tr><td className="c-name">{rows.length} item{rows.length === 1 ? "" : "s"}</td>{fields.map((f) => <CalcCell key={f.id} data={data} view={view} field={f} rows={rows} update={update} />)}</tr></tfoot>
      </table>
      <button type="button" className="c-new" onClick={() => A.addItem(cref)}><Icon name="plus" size={14} /> New</button>
    </div>
  );
}

/* ---------- Gallery and board ---------- */

const opens = (item) => ({ onClick: (e) => openDocFrom(e, item.docId), onAuxClick: (e) => e.button === 1 && openDocFrom(e, item.docId) });
function GalleryView({ data, view, cref, rows }) {
  const docs = useStore((s) => s.library.docs), fields = C.visibleFields(data, view).slice(0, 3);
  return (
    <div className="c-gallery">{rows.map((it) => {
      const tint = docs[it.docId]?.tint ?? "#d9d4ca", title = A.pageTitle(it.docId);
      return (
        <button key={it.id} type="button" className="c-card" aria-label={`Open ${title}`} onContextMenu={deleteMenu(cref, it)} {...opens(it)}>
          <span className="c-cover" style={{ background: tint, color: isDark(tint) ? "#ffffff" : "#5c5850" }}>{title.slice(0, 1).toUpperCase()}</span><b>{title}</b>
          {fields.map((f) => [f, C.display(data, it, f.id, A.pageTitle)]).filter(([, v]) => v).map(([f, v]) => <small key={f.id}>{f.name}: {v}</small>)}
        </button>
      );
    })}</div>
  );
}

function Column({ data, view, cref, group }) {
  const [over, setOver] = useState(false);
  const field = C.fieldOf(data, view.groupBy), lines = data.fields.filter((f) => f.id !== view.groupBy).slice(0, 2);
  const drop = (e) => { e.preventDefault(); setOver(false); const id = e.dataTransfer.getData("application/x-draft-item"); if (id) A.updateCollection(cref, (c) => C.moveCard(c, id, view.groupBy, group.key)); };
  const add = () => { const v = field && C.valueFor(field, group.key); A.addItem(cref, { values: v == null ? {} : { [field.id]: v } }); };
  return (
    <section className={cx("c-column", over && "over")} aria-label={group.key ?? "No value"} onDragOver={(e) => { if (e.dataTransfer.types.includes("application/x-draft-item")) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(false)} onDrop={drop}>
      <header><b>{group.key ?? "No value"}</b><small>{group.items.length}</small><span className="spacer" /><IconButton icon="plus" size={13} label={`New item in ${group.key ?? "No value"}`} onClick={add} /></header>
      {group.items.map((it) => (
        <button key={it.id} type="button" className="c-tile" draggable={!!field} onDragStart={(e) => { e.dataTransfer.setData("application/x-draft-item", it.id); e.dataTransfer.effectAllowed = "move"; }} onContextMenu={deleteMenu(cref, it)} {...opens(it)}>
          <b>{A.pageTitle(it.docId)}</b>{lines.map((f) => C.display(data, it, f.id, A.pageTitle)).filter(Boolean).map((v, i) => <small key={i}>{v}</small>)}
        </button>
      ))}
    </section>
  );
}
const BoardView = ({ data, view, cref }) => <div className="c-board">{C.groupsOf(data, view, A.pageTitle).map((g) => <Column key={g.key ?? "\u0000none"} data={data} view={view} cref={cref} group={g} />)}</div>;

/* ---------- Header ---------- */

function sortItems(data, view, update) {
  const sort = view.sort ?? [];
  const next = (id, now) => (!now ? [...sort, { field: id, ascending: true }] : now.ascending !== false ? sort.map((s) => (s === now ? { ...s, ascending: false } : s)) : sort.filter((s) => s !== now));
  const rows = [{ id: C.TITLE, name: "Name" }, ...data.fields].map((f) => { const now = sort.find((s) => s.field === f.id); return { label: f.name, icon: now ? (now.ascending !== false ? "up" : "down") : undefined, run: () => update({ sort: next(f.id, now) }) }; });
  return [...rows, ...(sort.length ? ["-", { label: "Clear Sort", run: () => update({ sort: [] }) }] : [])];
}
function viewItems(data, view, cref) {
  const add = (type) => () => A.updateCollection(cref, (c) => { const v = C.makeView(VIEW_LABELS[type], type, type === "kanban" ? { groupBy: c.fields.find((f) => f.type === "select")?.id } : {}); return { ...c, views: [...c.views, v], activeView: v.id }; });
  const remove = () => A.updateCollection(cref, (c) => { const views = c.views.filter((v) => v.id !== view.id); return { ...c, views, activeView: views[0].id }; });
  return [...C.VIEW_TYPES.map((t) => ({ label: `Add ${VIEW_LABELS[t]}`, icon: VIEW_ICONS[t], run: add(t) })), ...(data.views.length > 1 ? ["-", { label: `Delete “${view.name}”`, icon: "trash", danger: true, run: remove }] : [])];
}

function Header({ data, view, cref, rows, update }) {
  const [pop, setPop] = useState(null);
  const open = (kind) => (e) => { const { left, right, top, bottom } = e.currentTarget.getBoundingClientRect(); setPop(pop?.kind === kind ? null : { kind, rect: { left, right, top, bottom } }); };
  const more = [{ label: "Export CSV…", icon: "download", run: () => A.exportCSV(cref) }, { label: "Import CSV…", icon: "upload", run: () => A.importCSV(cref) }, "-", { label: "Open Document", icon: "doc", run: () => openDoc(cref.docId, cref.blockId) }];
  const sorts = view.sort?.length ?? 0, filters = view.filters?.length ?? 0;
  const groups = data.fields.filter((f) => GROUPABLE.includes(f.type)).map((f) => ({ label: f.name, checked: f.id === view.groupBy, run: () => update({ groupBy: f.id }) }));
  return (
    <header className="c-head">
      <div>
        <IconButton icon="back" label="Back (Ctrl+[)" className="round" onClick={goBack} />
        <CommitInput className="c-title" value={data.name ?? ""} placeholder="Collection name" aria-label="Collection name" onCommit={(name) => A.updateCollection(cref, (c) => ({ ...c, name }))} />
        <small>{rows.length} of {data.items.length}</small><button type="button" className="button primary" onClick={() => A.addItem(cref)}><Icon name="plus" size={14} /> New Item</button>
        <IconButton icon="more" label="More" onClick={(e) => openMenu(e.currentTarget, more)} />
      </div>
      <div className="c-tools">
        <Segmented label="View" value={view.id} options={data.views.map((v) => ({ id: v.id, label: v.name, icon: VIEW_ICONS[v.type] ?? "table" }))} onChange={(activeView) => A.updateCollection(cref, (c) => ({ ...c, activeView }))} />
        <IconButton icon="plus" label="Add or delete views" onClick={(e) => openMenu(e.currentTarget, viewItems(data, view, cref))} /><span className="spacer" />
        <button type="button" title="Click a field for ascending, again for descending, a third time to remove it" onClick={(e) => openMenu(e.currentTarget, sortItems(data, view, update))}><Icon name="sort" size={14} /> Sort{sorts ? ` (${sorts})` : ""}</button>
        <button type="button" aria-expanded={pop?.kind === "filter"} onClick={open("filter")}><Icon name="filter" size={14} /> Filter{filters ? ` (${filters})` : ""}</button>
        {view.type === "kanban" && <button type="button" onClick={(e) => openMenu(e.currentTarget, groups)}><Icon name="board" size={14} /> {`Group: ${C.fieldOf(data, view.groupBy)?.name ?? "None"}`}</button>}
        <button type="button" aria-expanded={pop?.kind === "fields"} onClick={open("fields")}><Icon name="sliders" size={14} /> Fields</button>
      </div>
      {pop && <Popover rect={pop.rect} close={() => setPop(null)} label={pop.kind === "filter" ? "Filter" : "Fields"}>{pop.kind === "filter" ? <FilterEditor data={data} view={view} update={update} /> : <FieldsEditor data={data} view={view} cref={cref} update={update} />}</Popover>}
    </header>
  );
}

function useUndoKeys(cref) {
  useEffect(() => {
    const keys = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.target.closest?.("input, textarea")) return;
      const key = e.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      e.preventDefault();
      if (key === "y" || e.shiftKey) A.redoCollection(cref); else A.undoCollection(cref);
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, [cref]);
}

const VIEWS = { gallery: GalleryView, kanban: BoardView };
export function CollectionScreen({ docId, blockId }) {
  const cref = useMemo(() => ({ docId, blockId }), [docId, blockId]);
  const doc = useStore((s) => s.docs[docId]), docs = useStore((s) => s.library.docs);
  const [missing, setMissing] = useState(false);
  useUndoKeys(cref);
  useEffect(() => { if (!doc) ensureDoc(docId).then((d) => setMissing(!d), (e) => { console.error(e); setMissing(true); }); }, [docId]);
  const data = useMemo(() => C.collectionOf(doc && findBlock(doc.content, blockId)), [doc, blockId]);
  const view = data && C.activeViewOf(data);
  const rows = useMemo(() => (data ? C.rowsOf(data, view, A.pageTitle) : []), [data, view, docs]);
  if (!data) return doc || missing ? <div className="empty-state"><Icon name="collection" size={28} /><h2>Collection not found</h2><p>This collection is no longer in its document.</p></div> : null;
  const View = VIEWS[view.type] ?? TableView, update = (patch) => A.updateView(cref, view.id, patch);
  return <div className="collection"><Header data={data} view={view} cref={cref} rows={rows} update={update} /><div className="c-body"><View data={data} view={view} cref={cref} rows={rows} update={update} /></div></div>;
}
