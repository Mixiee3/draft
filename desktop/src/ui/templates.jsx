// "New from Template": built-in templates and the user's own (Templates.swift).
import { useMemo, useState } from "preact/hooks";
import { BUILT_IN_TEMPLATES, ownTemplates } from "../core/templates.js";
import { titleOf } from "../core/library.js";
import { includesFolded } from "../core/text.js";
import { setState, useStore } from "./store.js";
import { confirm, openMenu } from "./actions/feedback.js";
import { createFromTemplate, deleteTemplate } from "./actions/library.js";
import { openDoc } from "./actions/tabs.js";
import { Icon } from "./icons.jsx";
import { cx } from "./widgets.jsx";
import { Modal } from "./overlays.jsx";

const ALL = "All";
const close = () => setState({ overlay: null });

export function TemplatePicker() {
  const lib = useStore((s) => s.library), [query, setQuery] = useState(""), [category, setCategory] = useState(ALL), [at, setAt] = useState(0);
  const every = useMemo(() => [
    ...ownTemplates(lib).map((m) => ({ id: m.id, title: titleOf(m), category: m.template || "General", own: true })).sort((a, b) => a.title.localeCompare(b.title)), ...BUILT_IN_TEMPLATES,
  ], [lib.docs]);
  const shown = every.filter((t) => (category === ALL || t.category === category) && (!query.trim() || includesFolded(t.title, query.trim())));
  const pick = (t) => { if (t) { close(); createFromTemplate(t.id); } };
  const remove = async (t) => { if (await confirm({ title: `Delete the template “${t.title}”?`, text: "Documents made from it stay. This cannot be undone.", action: "Delete", danger: true })) deleteTemplate(t.id); };
  const menu = (t) => (e) => openMenu(e, t.own ? [{ label: "Edit Template", icon: "pencil", run: () => { close(); openDoc(t.id); } }, { label: "Delete Template…", icon: "trash", danger: true, run: () => remove(t) }] : [{ label: "Use Template", icon: "docPlus", run: () => pick(t) }]);
  const keys = (e) => {
    if (e.key === "Enter") { e.preventDefault(); pick(shown[at]); }
    if (["ArrowDown", "ArrowUp"].includes(e.key) && shown.length) { e.preventDefault(); setAt((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length); }
  };
  return (
    <Modal close={close} className="quick templates" label="New from Template">
      <div className="quick-field"><Icon name="template" size={16} /><input value={query} placeholder="New from Template…" aria-label="Search templates" onInput={(e) => { setQuery(e.currentTarget.value); setAt(0); }} onKeyDown={keys} /></div>
      <div className="t-chips">{[ALL, ...[...new Set(every.map((t) => t.category))].sort()].map((c) => <button key={c} type="button" aria-pressed={c === category} className={cx(c === category && "on")} onClick={() => { setCategory(c); setAt(0); }}>{c}</button>)}</div>
      <div className="quick-list">{shown.map((t, i) => <button key={t.id} type="button" className={cx(i === at && "on")} onMouseMove={() => i !== at && setAt(i)} onClick={() => pick(t)} onContextMenu={menu(t)}><Icon name={t.own ? "star" : "template"} size={15} /><span>{t.title}</span><small>{t.category}{t.own ? " · yours" : ""}</small></button>)}{!shown.length && <p className="panel-note">No template matches.</p>}</div>
      <p className="t-hint">Save any document as a template from its Info panel. Right-click your own to edit or delete it.</p>
    </Modal>
  );
}
