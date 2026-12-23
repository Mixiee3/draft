// Every style: the chosen one is previewed with this note's title before it is applied (StyleStudio.swift).
import { useState } from "preact/hooks";
import { contrast } from "../core/color.js";
import { titleOf } from "../core/library.js";
import { builtInStyles, presetStyles } from "../core/styles-data.js";
import { allStyles, styleById } from "../core/styles.js";
import { includesFolded } from "../core/text.js";
import { openMenu } from "./actions/feedback.js";
import { setAppearance } from "./actions/library.js";
import { duplicate, rename, styleMenu, togglePin } from "./actions/styles.js";
import { Icon } from "./icons.jsx";
import { Modal } from "./modal.jsx";
import { setState, useStore } from "./store.js";
import { cx, IconButton, StyleThumb } from "./widgets.jsx";

const close = () => setState({ overlay: null });

function Preview({ style: s, own, title, inUse, apply, select }) {
  return (
    <div className="style-preview">
      <h5>Preview</h5>
      <StyleThumb tokens={s.tokens} name={title} big />
      <b>{s.name}</b><small>Text contrast {contrast(s.tokens.textColor, s.tokens.pageColor).toFixed(1)}:1</small>
      <button type="button" className="button primary" disabled={inUse} onClick={apply}>{inUse ? "In Use" : "Apply to This Document"}</button>
      <div className="style-actions"><button type="button" className="button small" onClick={() => select(duplicate(s))}>Duplicate</button>
        {own && <><button type="button" className="button small" onClick={() => rename(s)}>Rename…</button><button type="button" className="button small" onClick={() => togglePin(s)}>{s.pinned ? "Unpin" : "Pin"}</button></>}</div>
    </div>
  );
}

export function StyleGallery({ docId }) {
  const lib = useStore((s) => s.library), current = useStore((s) => s.docs[docId]?.appearance.styleId), [query, setQuery] = useState(""), [selected, setSelected] = useState(null);
  const { userStyles, settings } = lib, pick = styleById(selected ?? current, userStyles), isOwn = (s) => userStyles.some((u) => u.id === s.id);
  const match = (s) => !query.trim() || includesFolded(s.name, query.trim());
  const groups = [["My styles", allStyles(userStyles).filter(isOwn)], ["Draft styles", builtInStyles], ["Backgrounds", presetStyles]].map(([t, l]) => [t, l.filter(match)]).filter(([, l]) => l.length);
  const apply = (id) => { setAppearance(docId, (a) => ({ ...a, styleId: id, overrides: {} })); close(); };
  const menu = (s) => [{ label: "Apply", icon: "brush", disabled: s.id === current, run: () => apply(s.id) }, ...styleMenu(s, isOwn(s), setSelected)];
  const cell = (s) => (
    <div key={s.id} className={cx("style-cell", pick.id === s.id && "on", current === s.id && "in-use")} onContextMenu={(e) => openMenu(e, menu(s))}>
      <button type="button" aria-label={s.name} aria-pressed={pick.id === s.id} onClick={() => setSelected(s.id)} onDblClick={() => apply(s.id)}><StyleThumb tokens={s.tokens} name={s.name} /></button>
      <span>{s.pinned && <Icon name="pin" size={11} />}{s.name}{settings.defaultStyleId === s.id && <em>Default</em>}<IconButton icon="more" size={13} label={`More for ${s.name}`} onClick={(e) => openMenu(e.currentTarget, menu(s))} /></span>
    </div>
  );
  return (
    <Modal close={close} className="gallery-modal" label="Style Gallery">
      <div className="panel-head"><h3>Style Gallery</h3><IconButton icon="close" label="Close" onClick={close} /></div>
      <div className="gallery-body">
        <div className="gallery-list">
          <div className="field"><Icon name="search" size={14} /><input value={query} placeholder="Search styles" aria-label="Search styles" onInput={(e) => setQuery(e.currentTarget.value)} /></div>
          <div className="modal-scroll">{groups.map(([title, list]) => <section key={title}><h5>{title}</h5><div className="style-grid">{list.map(cell)}</div></section>)}</div>
        </div>
        <Preview style={pick} own={isOwn(pick)} title={titleOf(lib.docs[docId])} inUse={pick.id === current} apply={() => apply(pick.id)} select={setSelected} />
      </div>
    </Modal>
  );
}
