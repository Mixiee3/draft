// One value of a collection item, edited where it stands.
import { useMemo, useState } from "preact/hooks";
import * as C from "../../core/collections.js";
import { liveDocs, titleOf } from "../../core/library.js";
import { tagColor } from "../../core/tags.js";
import { includesFolded } from "../../core/text.js";
import { getState, useStore } from "../store.js";
import { openMenu } from "../actions/feedback.js";
import { deleteItem, pageTitle, updateCollection } from "../actions/collections.js";
import { renameDoc } from "../actions/library.js";
import { openDocFrom } from "../actions/tabs.js";
import { Icon } from "../icons.jsx";
import { Checkbox, CommitInput, cx, IconButton, Popover } from "../widgets.jsx";

const SHOWN_DOCS = 200;
const Chip = ({ text }) => (text ? <span className="c-chip" style={{ "--chip": tagColor(text, getState().library.settings) }}>{text}</span> : <span className="c-none">—</span>);

export function NameCell({ cref, item }) {
  const title = useStore((s) => s.library.docs[item.docId]?.title ?? "");
  return (
    <td className="c-name"><div>
      <CommitInput value={title} placeholder="Untitled" aria-label="Name" onCommit={(t) => renameDoc(item.docId, t)} />
      <IconButton icon="external" size={13} label={`Open ${title || "Untitled"}`} onClick={(e) => openDocFrom(e, item.docId)} /><IconButton icon="trash" size={13} label="Delete Item" onClick={() => deleteItem(cref, item.id)} />
    </div></td>
  );
}

/** A searchable list with checkmarks: options of a multi-select, or documents of a relation. */
function ManyPicker({ choices, selected, onChange, rect, close, placeholder }) {
  const [query, setQuery] = useState("");
  const shown = choices.filter((c) => !query.trim() || includesFolded(c.label, query.trim())).slice(0, SHOWN_DOCS);
  const toggle = (id) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <Popover rect={rect} close={close} className="c-picker" label={placeholder}>
      <input className="text-input" value={query} placeholder={placeholder} aria-label={placeholder} onInput={(e) => setQuery(e.currentTarget.value)} />
      <div>{shown.map((c) => <button key={c.id} type="button" role="checkbox" aria-checked={selected.includes(c.id)} className={cx(selected.includes(c.id) && "on")} onClick={() => toggle(c.id)}><Icon name={selected.includes(c.id) ? "check" : "circle"} size={13} /><span>{c.label}</span></button>)}{!shown.length && <p className="panel-note">{choices.length ? `Nothing matches “${query}”.` : "Add options under Fields first."}</p>}</div>
    </Popover>
  );
}
function ManyCell({ data, field, item, set }) {
  const [rect, setRect] = useState(null), docs = useStore((s) => s.library);
  const selected = Array.isArray(item.values?.[field.id]) ? item.values[field.id] : [];
  const choices = useMemo(() => {
    if (!rect) return [];
    if (field.type === "multiSelect") return [...new Set([...(field.options ?? []), ...selected])].map((o) => ({ id: o, label: o }));
    return liveDocs(docs).map((m) => ({ id: m.id, label: titleOf(m) })).sort((a, b) => Number(selected.includes(b.id)) - Number(selected.includes(a.id)) || a.label.localeCompare(b.label));
  }, [rect, docs, field]);
  const text = C.display(data, item, field.id, pageTitle);
  return (
    <>
      <button type="button" className="c-value" aria-label={`${field.name}: ${text || "empty"}`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setRect({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }); }}>{selected.length ? selected.map((v) => <Chip key={v} text={field.type === "relation" ? pageTitle(v) : v} />) : <Chip />}</button>
      {rect && <ManyPicker rect={rect} close={() => setRect(null)} choices={choices} selected={selected} onChange={(v) => set(v.length ? v : null)} placeholder={field.type === "relation" ? "Find a document" : "Find an option"} />}
    </>
  );
}

function SelectCell({ field, value, set }) {
  const items = [...(field.options ?? []).map((o) => ({ label: o, checked: o === value, run: () => set(o) })), ...(value ? ["-", { label: "Clear", run: () => set(null) }] : [])];
  const empty = [{ label: "Add options under Fields first", disabled: true }];
  return <button type="button" className="c-value" aria-label={`${field.name}: ${value ?? "empty"}`} onClick={(e) => openMenu(e.currentTarget, items.length ? items : empty)}><Chip text={value} /></button>;
}
function TextCell({ data, field, item, set }) {
  const commit = (text) => {
    const value = C.valueFor(field, text);
    if (field.type === "number" && text && value === null) return false; // not a number: the old value stays
    set(value);
    return true;
  };
  return <CommitInput className={cx("c-input", field.type === "url" && "url")} inputMode={field.type === "number" ? "decimal" : undefined} value={C.display(data, item, field.id, pageTitle)} aria-label={field.name} onCommit={commit} />;
}

export function Cell({ cref, data, field, item }) {
  const value = item.values?.[field.id];
  const set = (v) => updateCollection(cref, (c) => C.setValue(c, item.id, field.id, v));
  const body = () => {
    switch (field.type) {
      case "checkbox": return <Checkbox checked={value === true} label={field.name} onChange={set} />;
      case "select": return <SelectCell field={field} value={typeof value === "string" ? value : null} set={set} />;
      case "multiSelect": case "relation": return <ManyCell data={data} field={field} item={item} set={set} />;
      case "date": return <input type="date" className={cx("c-input", !value && "empty")} value={typeof value === "string" ? value.slice(0, 10) : ""} aria-label={field.name} onChange={(e) => set(e.currentTarget.value || null)} />;
      default: return <TextCell data={data} field={field} item={item} set={set} />;
    }
  };
  return <td>{body()}</td>;
}
