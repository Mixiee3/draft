// What every settings page is made of.
import { setSettings } from "../actions/save.js";
import { getState, setState, useSettings } from "../store.js";
import { openView } from "../actions/tabs.js";
import { Icon } from "../icons.jsx";
import { cx, Switch } from "../widgets.jsx";

export const Group = ({ title, note, children }) => <>{title && <h5>{title}</h5>}<div className="sheet">{children}</div>{note && <p className="panel-note">{note}</p>}</>;
export const Option = ({ title, text, children, className }) => <div className={cx("option", className)}><div><b>{title}</b>{text && <p>{text}</p>}</div>{children}</div>;
export const Toggle = ({ name, title, text }) => { const s = useSettings(); return <Option title={title} text={text}><Switch label={title} on={s[name]} onChange={(on) => setSettings({ [name]: on })} /></Option>; };
/** Shows `value` and nothing else: a choice the person takes back must not stay on screen. */
const picked = (value, onChange) => ({ currentTarget: field }) => { const next = field.value; field.value = value; onChange(next); };
export const Choice = ({ value, options, onChange, label }) => <select value={value} aria-label={label} onChange={picked(value, onChange)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
export const Small = ({ primary, danger, children, ...rest }) => <button type="button" className={cx("button small", primary && "primary", danger && "danger")} {...rest}>{children}</button>;
/** One line of a result: an icon and what it means. */
export const Fact = ({ icon, tone, children }) => <p className={cx("fact", tone)}><Icon name={icon} size={14} /><span>{children}</span></p>;

export function showSettings(pane, more = {}) { setState({ settingsPane: pane, ...more }); if (getState().library) openView({ kind: "settings" }); }
export const dateTime = (at) => new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
export const dateOnly = (at) => new Date(at).toLocaleDateString([], { dateStyle: "medium" });
