// Settings: a section list in the rail and one page of options.
import { ownTemplates } from "../../core/templates.js";
import { useEffect, useState } from "preact/hooks";
import { liveDocs, titleOf } from "../../core/library.js";
import { allStyles } from "../../core/styles.js";
import { getState, setState, useSettings, useStore } from "../store.js";
import { attempt, toast } from "../actions/feedback.js";
import * as A from "../actions/library.js";
import { exportMarkdown } from "../actions/export.js";
import { rebuildIndex, setSettings } from "../actions/save.js";
import { goBack } from "../actions/tabs.js";
import { Icon } from "../icons.jsx";
import { cx, IconButton, Segmented, Switch } from "../widgets.jsx";
import { AgentsPane } from "./settings-agents.jsx";
import { AssistantPane } from "./settings-assistant.jsx";
import { SpellingOptions } from "./settings-spelling.jsx";
import { RecoveryPane } from "./settings-recovery.jsx";
import { SyncPane } from "./settings-sync.jsx";
import { UpdatesGroup } from "./settings-updates.jsx";
import { RailTop, Row } from "../rail.jsx";
import { sizeText } from "../../core/text.js";

const PANES = [["appearance", "Appearance", "palette"], ["editor", "Editor", "cursor"], ["space", "Space", "layers"], ["daily", "Daily Notes & Tasks", "calendar"], ["tags", "Tags", "hash"], ["sync", "Sync", "sync"], ["assistant", "Assistant", "effects"], ["agents", "Agents", "bot"], ["data", "Data & Storage", "drive"], ["recovery", "Recovery", "restore"], ["stats", "Stats", "stats"], ["about", "About Draft", "info"]];
const ACCENTS = ["#5b6cf0", "#2f9bd8", "#e0558f", "#2fae8c", "#9b6cf0", "#e0a42e", "#8a8d94"];
const SECTION_NAMES = { today: "Today", calendar: "Calendar", tasks: "Tasks", starred: "Starred", folders: "Folders", tags: "Tags" };
const HOURS = Array.from({ length: 18 }, (_, i) => i + 5), WORDS_PER_MINUTE = 230;

const Group = ({ title, children }) => <><h5>{title}</h5><div className="sheet">{children}</div></>;
const Option = ({ title, text, children }) => <div className="option"><div><b>{title}</b>{text && <p>{text}</p>}</div>{children}</div>;
const Toggle = ({ name, title, text }) => { const s = useSettings(); return <Option title={title} text={text}><Switch label={title} on={s[name]} onChange={(on) => setSettings({ [name]: on })} /></Option>; };
const Choice = ({ value, options, onChange, label }) => <select value={value} aria-label={label} onChange={(e) => onChange(e.currentTarget.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;

function Appearance() {
  const s = useSettings();
  const hidden = new Set(s.sidebarHidden);
  const show = (id, on) => setSettings({ sidebarHidden: on ? s.sidebarHidden.filter((x) => x !== id) : [...s.sidebarHidden, id] });
  const move = (i, d) => { const o = [...s.sidebarOrder]; [o[i], o[i + d]] = [o[i + d], o[i]]; setSettings({ sidebarOrder: o }); };
  return (
    <>
      <h5>Theme</h5><div className="themes">{[["system", "System"], ["light", "Light"], ["dark", "Dark"]].map(([id, l]) => <button key={id} type="button" aria-pressed={s.theme === id} className={cx(id, s.theme === id && "on")} onClick={() => setSettings({ theme: id })}><span><i /></span>{l}</button>)}</div>
      <h5>Accent color</h5><div className="sheet accents">{ACCENTS.map((c) => <button key={c} type="button" aria-label={c} aria-pressed={s.accent === c} className={cx("swatch big", s.accent === c && "on")} style={{ background: c }} onClick={() => setSettings({ accent: c })} />)}</div>
      <Group title="Window and motion"><Toggle name="useDocStyleForApp" title="Tint the app with the document's style" text="The sidebar and tab strip take the open document's colors." /><Toggle name="paperFollowsAppearance" title="Paper follows dark mode" text="Documents in the Paper style turn dark with the app. Exports keep the light page." /><Toggle name="reduceMotion" title="Reduce animations" text="Panels and screens fade instead of moving." /></Group>
      <Group title="Sidebar">{["today", "calendar", "tasks"].map((id) => <Option key={id} title={SECTION_NAMES[id]}><Switch label={SECTION_NAMES[id]} on={!hidden.has(id)} onChange={(on) => show(id, on)} /></Option>)}{s.sidebarOrder.map((id, i) => <Option key={id} title={SECTION_NAMES[id]}><IconButton icon="chevronUp" label="Move up" disabled={i === 0} onClick={() => move(i, -1)} /><IconButton icon="chevronDown" label="Move down" disabled={i === s.sidebarOrder.length - 1} onClick={() => move(i, 1)} /><Switch label={SECTION_NAMES[id]} on={!hidden.has(id)} onChange={(on) => show(id, on)} /></Option>)}</Group>
    </>
  );
}
function EditorPane() {
  const s = useSettings(), userStyles = useStore((x) => x.library.userStyles);
  return (
    <>
      <Group title="Writing">
        <Option title="Completed tasks"><Segmented label="Completed tasks" value={s.completedTasks} options={[{ id: "strike", label: "Strike" }, { id: "dim", label: "Dim" }, { id: "none", label: "Plain" }]} onChange={(completedTasks) => setSettings({ completedTasks })} /></Option>
        <Option title="Style for new documents"><Choice label="Style for new documents" value={s.defaultStyleId} options={allStyles(userStyles).map((x) => [x.id, x.name])} onChange={(defaultStyleId) => setSettings({ defaultStyleId })} /></Option>
        <Option title="Dates in text"><Segmented label="Dates in text" value={s.dateStyle} options={[{ id: "chip", label: "Chip" }, { id: "plain", label: "Plain" }]} onChange={(dateStyle) => setSettings({ dateStyle })} /></Option>
      </Group>
      <SpellingOptions />
      <Group title="Keyboard"><Option title="Keyboard shortcuts" text="Everything the keyboard can do, with a search."><kbd>Ctrl+/</kbd><button type="button" className="button small" onClick={() => setState({ overlay: { kind: "shortcuts" } })}>Show</button></Option></Group>
    </>
  );
}
function SpacePane() {
  const lib = useStore((s) => s.library);
  const count = (id) => Object.values(lib.docs).filter((m) => (m.spaceId ?? lib.spaces[0].id) === id).length;
  return <Group title="Spaces">{lib.spaces.map((s) => <Option key={s.id} title={s.id === lib.space.id ? lib.space.name : s.name} text={`${count(s.id)} documents${s.id === lib.space.id ? " · open now" : ""}`}>{s.id === lib.space.id ? <button type="button" className="button small" onClick={A.renameSpace}>Rename…</button> : <><button type="button" className="button small" onClick={() => A.switchSpace(s.id)}>Switch</button><button type="button" className="button small" disabled={count(s.id) > 0} title={count(s.id) ? "Only an empty Space can be deleted" : ""} onClick={() => A.deleteSpace(s.id)}>Delete</button></>}</Option>)}<Option title="Separate documents, folders, tags and settings"><button type="button" className="button small" onClick={A.createSpace}>New Space…</button></Option></Group>;
}
function DailyPane() {
  const s = useSettings(), lib = useStore((x) => x.library);
  const docs = [...ownTemplates(lib).map((m) => [m.id, `${titleOf(m)} (template)`]), ...liveDocs(lib).filter((m) => !m.dailyDate).map((m) => [m.id, titleOf(m)])];
  return (<>
    <Group title="Daily notes">
      <Toggle name="showDailyNotes" title="Show daily notes in All Docs" />
      <Option title="Start daily notes from" text="A copy of this document, with its style."><Choice label="Daily template" value={s.dailyTemplateId ?? ""} options={[["", "Empty note"], ...docs]} onChange={(v) => setSettings({ dailyTemplateId: v || null })} /></Option>
      <Option title="Week starts on"><Choice label="Week starts on" value={String(s.weekStart)} options={[["0", "System"], ["1", "Sunday"], ["2", "Monday"]]} onChange={(v) => setSettings({ weekStart: Number(v) })} /></Option>
      <Option title="A new day starts at" text="Late nights still count as the day before."><Choice label="A new day starts at" value={String(s.dayStartHour)} options={[0, 1, 2, 3, 4, 5, 6].map((h) => [String(h), `${String(h).padStart(2, "0")}:00`])} onChange={(v) => setSettings({ dayStartHour: Number(v) })} /></Option>
    </Group>
    <Group title="Reminders">
      <Toggle name="reminders" title="Remind me when tasks are due" text="A notification on this computer while Draft is open. What came up while it was closed is shown at the next start, for up to a day." />
      <Option title="Time for tasks with only a date"><Choice label="Time for tasks with only a date" value={String(s.reminderHour)} options={HOURS.map((h) => [String(h), `${String(h).padStart(2, "0")}:00`])} onChange={(v) => setSettings({ reminderHour: Number(v) })} /></Option>
    </Group>
  </>);
}
function TagsPane() {
  const { tagRules: r } = useSettings();
  const [custom, setCustom] = useState(r.custom.join(", "));
  const set = async (patch) => { setSettings({ tagRules: { ...getState().library.settings.tagRules, ...patch } }); await rebuildIndex(); };
  return (
    <Group title="What counts as a tag">
      <Option title="Ignore numbers" text="#12 stays plain text."><Switch label="Ignore numbers" on={r.ignoreNumeric} onChange={(ignoreNumeric) => set({ ignoreNumeric })} /></Option>
      <Option title="Ignore color codes" text="#ff8800 stays plain text."><Switch label="Ignore color codes" on={r.ignoreHex} onChange={(ignoreHex) => set({ ignoreHex })} /></Option>
      <Option title="Never treat as tags" text="Separate words with commas."><input className="text-input" value={custom} aria-label="Words to ignore" onInput={(e) => setCustom(e.currentTarget.value)} onBlur={() => set({ custom: custom.split(",").map((x) => x.trim()).filter(Boolean) })} /></Option>
    </Group>
  );
}
function DataPane() {
  const dir = useStore((s) => s.vaultDir), lib = useStore((s) => s.library), [size, setSize] = useState(null);
  useEffect(() => { attempt("Could not measure the vault", window.draft.vaultSize).then(setSize); }, []);
  return (
    <>
      <Group title="Vault"><Option title="Location" text={dir}><button type="button" className="button small" onClick={() => attempt("Could not open the folder", window.draft.revealVault)}>Show in Files</button></Option><Option title="Size on disk"><span>{size == null ? "…" : sizeText(typeof size === "number" ? size : size.bytes ?? 0)}</span></Option></Group>
      <Group title="Your data"><Option title="Export everything" text="Markdown files, attachments and a lossless copy."><button type="button" className="button small" onClick={() => exportMarkdown(liveDocs(lib).map((m) => m.id), "Draft export", true)}>Export…</button></Option><Option title="Rebuild the index" text="Links, tags and tasks are read again from your documents."><button type="button" className="button small" onClick={async () => { if (await rebuildIndex(true)) toast("Index rebuilt"); }}>Rebuild</button></Option></Group>
      <p className="panel-note">The folder uses the same file format as Draft for Mac. Do not open one folder in both apps at the same time. To have the same notes on two computers, use Sync.</p>
    </>
  );
}
function StatsPane() {
  const lib = useStore((s) => s.library), docs = liveDocs(lib), words = docs.reduce((n, m) => n + m.words, 0);
  const rows = [["Documents", docs.length], ["Words", words], ["Blocks", docs.reduce((n, m) => n + m.blocks, 0)], ["Folders", lib.folders.length], ["Daily notes", docs.filter((m) => m.dailyDate).length], ["Starred", docs.filter((m) => m.starred).length], ["Nested pages", docs.filter((m) => m.parentDocId).length], ["Minutes to read", Math.max(1, Math.ceil(words / WORDS_PER_MINUTE))]];
  return <Group title={lib.space.name}>{rows.map(([l, n]) => <Option key={l} title={l}><span>{n.toLocaleString()}</span></Option>)}</Group>;
}
function AboutPane() {
  const version = useStore((s) => s.version);
  return <><Group title="Draft"><Option title={`Version ${version}`} text="Draft for Linux and Windows. Free software under the AGPL-3.0."><button type="button" className="button small" onClick={() => attempt("Could not open the link", () => window.draft.openExternal("https://github.com/Mixiee3/draft"))}>Source</button></Option></Group><UpdatesGroup /><p className="panel-note">No account, no cloud, no tracking. Fonts: Inter, Source Serif 4, JetBrains Mono and Nunito (OFL). Icons: Lucide (ISC). Editor: ProseMirror (MIT).</p></>;
}

const CONTENT = { appearance: Appearance, editor: EditorPane, space: SpacePane, daily: DailyPane, tags: TagsPane, sync: SyncPane, assistant: AssistantPane, agents: AgentsPane, data: DataPane, recovery: RecoveryPane, stats: StatsPane, about: AboutPane };
export function SettingsRail() {
  const pane = useStore((s) => s.settingsPane);
  return <><RailTop /><div className="settings-title"><IconButton icon="back" label="Back" onClick={goBack} /><b>Settings</b></div><nav className="rail-scroll">{PANES.map(([id, label, icon]) => <Row key={id} icon={icon} label={label} active={pane === id} onOpen={() => setState({ settingsPane: id })} />)}</nav></>;
}
export function SettingsScreen() {
  const pane = useStore((s) => s.settingsPane), Content = CONTENT[pane];
  return <div className="settings"><div><div className="settings-tabs">{PANES.map(([id, label]) => <button key={id} type="button" className={cx(pane === id && "on")} onClick={() => setState({ settingsPane: id })}>{label}</button>)}</div><h1>{PANES.find(([id]) => id === pane)[1]}</h1><Content key={pane} /></div></div>;
}
