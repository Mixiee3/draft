// The Filter and Fields popovers of a collection.
import * as C from "../../core/collections.js";
import { newId } from "../../core/ids.js";
import { confirm, openMenu } from "../actions/feedback.js";
import { updateCollection } from "../actions/collections.js";
import { Icon } from "../icons.jsx";
import { CommitInput, IconButton, Segmented, Switch } from "../widgets.jsx";

const NO_VALUE = ["isEmpty", "isNotEmpty", "checked", "unchecked"];
const TYPE_LABELS = { text: "Text", number: "Number", select: "Select", multiSelect: "Multi-select", date: "Date", checkbox: "Checkbox", relation: "Relation", url: "Link" };

export function FilterEditor({ data, view, update }) {
  const rules = view.filters ?? [];
  const patch = (rule, change) => update({ filters: rules.map((r) => (r === rule ? { ...r, ...change } : r)) });
  return (
    <div className="c-editor">
      <div><b>Show items matching</b><Segmented label="Match" value={view.match ?? "all"} options={[{ id: "all", label: "all" }, { id: "any", label: "any" }]} onChange={(match) => update({ match })} /><span>of these:</span></div>
      {rules.map((r, i) => (
        <div key={r.id ?? i}>
          <select aria-label="Field" value={r.field} onChange={(e) => patch(r, { field: e.currentTarget.value })}>{[{ id: C.TITLE, name: "Name" }, ...data.fields].map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
          <select aria-label="Condition" value={r.op} onChange={(e) => patch(r, { op: e.currentTarget.value })}>{C.FILTER_OPS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
          {!NO_VALUE.includes(r.op) && <CommitInput className="text-input" value={r.value ?? ""} placeholder="Value" aria-label="Value" onCommit={(value) => patch(r, { value })} />}
          <IconButton icon="minusCircle" label="Remove condition" onClick={() => update({ filters: rules.filter((x) => x !== r) })} />
        </div>
      ))}
      <button type="button" className="link" onClick={() => update({ filters: [...rules, { id: newId("r_"), field: data.fields[0]?.id ?? C.TITLE, op: "is" }] })}><Icon name="plus" size={13} /> Add condition</button>
    </div>
  );
}

function FieldRow({ data, view, cref, field, update }) {
  const shown = view.visible ?? data.fields.map((f) => f.id), on = shown.includes(field.id);
  const change = (patch) => updateCollection(cref, (c) => C.patchField(c, field.id, patch));
  const remove = async () => {
    const used = data.items.some((it) => it.values?.[field.id] != null);
    if (!used || (await confirm({ title: `Delete the field “${field.name}”?`, text: "Its value is removed from every item. Ctrl+Z brings it back.", action: "Delete", danger: true }))) updateCollection(cref, (c) => C.removeField(c, field.id));
  };
  return (
    <div>
      <Switch label={`Show ${field.name}`} on={on} onChange={(show) => update({ visible: show ? [...shown, field.id] : shown.filter((x) => x !== field.id) })} />
      <CommitInput className="text-input" value={field.name} aria-label="Field name" onCommit={(name) => { if (!name.trim()) return false; change({ name: name.trim() }); return true; }} /><small>{TYPE_LABELS[field.type] ?? field.type}</small>
      {field.options && <CommitInput className="text-input wide" value={field.options.join(", ")} placeholder="Options, comma separated" aria-label={`Options of ${field.name}`} onCommit={(text) => change({ options: [...new Set(text.split(",").map((s) => s.trim()).filter(Boolean))] })} />}
      <IconButton icon="trash" size={14} label={`Delete field ${field.name}`} onClick={remove} />
    </div>
  );
}
export function FieldsEditor({ data, view, cref, update }) {
  const add = (type) => () => updateCollection(cref, (c) => {
    const f = C.makeField(TYPE_LABELS[type], type);
    return { ...c, fields: [...c.fields, f], views: c.views.map((v) => (v.visible ? { ...v, visible: [...v.visible, f.id] } : v)) };
  });
  return <div className="c-editor"><b>Fields</b>{data.fields.map((f) => <FieldRow key={f.id} data={data} view={view} cref={cref} field={f} update={update} />)}<button type="button" className="link" onClick={(e) => openMenu(e.currentTarget, C.FIELD_TYPES.map((t) => ({ label: TYPE_LABELS[t], run: add(t) })))}><Icon name="plus" size={13} /> Add field</button></div>;
}
