// The menu, for the main window and the Assistant's own one.
import { useEffect, useState } from "preact/hooks";
import { closeMenu, hideToast } from "./actions/feedback.js";
import { Icon } from "./icons.jsx";
import { cx, Swatches, useFloating, useOutside } from "./widgets.jsx";

function MenuItem({ item, onSub }) {
  if (item === "-") return <hr />;
  if (item.emoji) return <div className="emoji">{item.emoji.map((e) => <button key={e} type="button" onClick={() => { closeMenu(); item.pick(e); }}>{e}</button>)}</div>;
  if (item.swatches) return <div className="menu-swatches"><Swatches custom label={item.label} colors={item.swatches} value={item.value} onPick={(c) => { closeMenu(); item.pick(c); }} /></div>;
  const run = () => { if (item.items) { onSub(item); return; } closeMenu(); item.run(); };
  return <button type="button" role="menuitem" disabled={item.disabled} className={cx(item.danger && "danger")} onClick={run}><Icon name={item.checked ? "check" : item.icon ?? "blank"} size={15} style={item.checked || item.icon ? undefined : { visibility: "hidden" }} /><span>{item.label}</span>{item.hint && <kbd>{item.hint}</kbd>}{item.items && <Icon name="chevronRight" size={13} />}</button>;
}
export function Menu({ menu }) {
  const [sub, setSub] = useState(null);
  const items = sub?.items ?? menu.items;
  const [ref, style] = useFloating(menu.rect);
  useOutside(ref, closeMenu);
  useEffect(() => { ref.current?.querySelector("button:not(:disabled)")?.focus({ preventScroll: true }); }, [sub]);
  // Heard before the page: after a right-click in text the editor keeps the focus and would take these keys.
  useEffect(() => {
    const { ownerDocument: page } = ref.current, view = page.defaultView;
    const keys = (e) => {
      const all = [...ref.current.querySelectorAll("button:not(:disabled)")], i = all.indexOf(page.activeElement), down = e.key === "ArrowDown";
      if (down || e.key === "ArrowUp") all.at(down ? (i + 1) % all.length : Math.max(i, 0) - 1)?.focus();
      else if (e.key === "Escape") closeMenu();
      else if (e.key === "ArrowLeft" && sub) setSub(null);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    view.addEventListener("keydown", keys, true);
    return () => view.removeEventListener("keydown", keys, true);
  }, [sub]);
  return <div ref={ref} className="menu" style={style} role="menu">{sub && <button type="button" className="menu-back" onClick={() => setSub(null)}><Icon name="back" size={14} /><span>{sub.label}</span></button>}{items.map((item, i) => <MenuItem key={item.label ?? i} item={item} onSub={setSub} />)}</div>;
}

/** What `menu`'s own window shows; a menu knows the document it was opened from. */
export const MenuIn = ({ menu, page }) => (menu && (menu.page ?? document) === page ? <Menu key={`${menu.rect.left},${menu.rect.top}`} menu={menu} /> : null);
export function Toast({ toast }) {
  return toast && <div className="toast" role="status"><span>{toast.text}</span>{toast.action && <button type="button" onClick={() => { hideToast(); toast.action.run(); }}>{toast.action.label}</button>}</div>;
}
