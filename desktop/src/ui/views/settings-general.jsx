// Settings › Appearance, Editor, Space, Daily Notes & Tasks, Tags, Templates and Advanced (SettingsView.swift).
import { useState } from "preact/hooks";
import { liveDocs, titleOf } from "../../core/library.js";
import { allStyles } from "../../core/styles.js";
import { tagColor } from "../../core/tags.js";
import { BUILT_IN_TEMPLATES, ownTemplates } from "../../core/templates.js";
import { tagCounts } from "../../core/vaultindex.js";
import { getState, setState, useSettings, useStore } from "../store.js";
import { confirm, toast } from "../actions/feedback.js";
import * as A from "../actions/library.js";
import { rebuildIndex, setSettings } from "../actions/save.js";
import { openDoc, openView } from "../actions/tabs.js";
import { startTour } from "../actions/tour.js";
import { cx, IconButton, Segmented, Switch } from "../widgets.jsx";
import { SpellingOptions } from "./settings-spelling.jsx";
import { Choice, Group, Option, Small, Toggle } from "./settings-parts.jsx";

const THEMES = [["system", "System"], ["light", "Light"], ["dark", "Dark"]];
const ACCENTS = [["#5b6cf0", "Indigo"], ["#2f9bd8", "Blue"], ["#e0558f", "Pink"], ["#2fae8c", "Green"], ["#9b6cf0", "Purple"], ["#e0a42e", "Amber"], ["#8a8d94", "Graphite"]];
const SECTION_NAMES = { shared: "Shared with Me", today: "Today", calendar: "Calendar", tasks: "Tasks", starred: "Starred", folders: "Folders", tags: "Tags", trash: "Recently Deleted" };
const HOURS = Array.from({ length: 18 }, (_, i) => i + 5), DAY_STARTS = [0, 1, 2, 3, 4, 5, 6], TEMPLATE_CHOICES = 60;
const hour = (h) => [String(h), `${String(h).padStart(2, "0")}:00`];

function SidebarOptions() {
  const { sidebarHidden, sidebarOrder } = useSettings();
  const show = (id, on) => setSettings({ sidebarHidden: on ? sidebarHidden.filter((x) => x !== id) : [...sidebarHidden, id] });
  const move = (i, d) => setSettings({ sidebarOrder: sidebarOrder.with(i, sidebarOrder[i + d]).with(i + d, sidebarOrder[i]) });
  const row = (id, i = -1) => (
    <Option key={id} title={SECTION_NAMES[id]}>
      {i >= 0 && <><IconButton icon="chevronUp" label={`Move ${SECTION_NAMES[id]} up`} disabled={i === 0} onClick={() => move(i, -1)} /><IconButton icon="chevronDown" label={`Move ${SECTION_NAMES[id]} down`} disabled={i === sidebarOrder.length - 1} onClick={() => move(i, 1)} /></>}
      <Switch label={`Show ${SECTION_NAMES[id]}`} on={!sidebarHidden.includes(id)} onChange={(on) => show(id, on)} />
    </Option>
  );
  return <Group title="Sidebar" note="Hidden items stay reachable from the menus and Quick Open.">{["shared", "today", "calendar", "tasks"].map((id) => row(id))}{sidebarOrder.map(row)}{row("trash")}</Group>;
}
export function Appearance() {
  const s = useSettings();
  return (
    <>
      <h5>Theme</h5><div className="themes">{THEMES.map(([id, l]) => <button key={id} type="button" aria-pressed={s.theme === id} className={cx(id, s.theme === id && "on")} onClick={() => setSettings({ theme: id })}><span><i /></span>{l}</button>)}</div>
      <h5>Accent color</h5><div className="sheet accents">{ACCENTS.map(([c, name]) => <button key={c} type="button" title={name} aria-label={`${name} accent`} aria-pressed={s.accent === c} className={cx("swatch big", s.accent === c && "on")} style={{ background: c }} onClick={() => setSettings({ accent: c })} />)}</div>
      <Group title="Window and motion">
        <Toggle name="useDocStyleForApp" title="Tint the app with the document's style" text="The sidebar and tab strip take the open document's colors." />
        <Toggle name="paperFollowsAppearance" title="Paper follows dark mode" text="Documents in the Paper style turn dark with the app. Exports keep the light page." />
        <Toggle name="reduceMotion" title="Reduce animations" text="Panels and screens fade instead of moving. Your system's own setting for this does the same." />
        <Toggle name="simplifyEffectsWithIncreaseContrast" title="Simplify text effects with Increase Contrast" text="When your system asks for more contrast, show effects as one still, readable color: no gradients, Spectrum motion, glow, shadow or outline. Effect colors are kept readable either way." />
      </Group>
      <SidebarOptions />
      <Group title="Getting started"><Option title="Welcome and tour" text="See the short introduction to Draft again."><Small onClick={startTour}>Replay Tour</Small></Option></Group>
    </>
  );
}

export function EditorPane() {
  const s = useSettings(), userStyles = useStore((x) => x.library.userStyles);
  return (
    <>
      <Group title="Writing">
        <Option title="Completed tasks" text="How checked items look in documents."><Choice label="Completed tasks" value={s.completedTasks} options={[["strike", "Strikethrough"], ["dim", "Dimmed"], ["none", "Unchanged"]]} onChange={(completedTasks) => setSettings({ completedTasks })} /></Option>
        <Option title="Style for new documents"><Choice label="Style for new documents" value={s.defaultStyleId} options={allStyles(userStyles).map((x) => [x.id, x.name])} onChange={(defaultStyleId) => setSettings({ defaultStyleId })} /></Option>
        <Option title="Dates in documents" text="Only the look changes; the dates stay the same."><Segmented label="Dates in documents" value={s.dateStyle === "chip" ? "chip" : "text"} options={[{ id: "chip", label: "Chips" }, { id: "text", label: "Plain text" }]} onChange={(dateStyle) => setSettings({ dateStyle })} /></Option>
      </Group>
      <SpellingOptions />
      <Group title="Keyboard shortcuts" note="The Format and Insert menus list every editor shortcut."><Option title="Keyboard shortcuts" text="Everything the keyboard can do, with a search."><kbd>Ctrl+/</kbd><Small onClick={() => setState({ overlay: { kind: "shortcuts" } })}>Show Shortcuts</Small></Option></Group>
    </>
  );
}

export function SpacePane() {
  const lib = useStore((s) => s.library), here = lib.space.id;
  const count = (id) => Object.values(lib.docs).filter((m) => (m.spaceId ?? lib.spaces[0].id) === id).length;
  return (
    <>
      <Group title="This Space"><Option title={lib.space.name}><Small onClick={A.renameSpace}>Rename…</Small></Option></Group>
      <Group title="All Spaces" note="Each Space has its own folders, documents, tags, tasks and tabs, and keeps its own theme, accent, daily-note and tag settings. Templates and styles are shared.">
        {lib.spaces.map((s) => (
          <Option key={s.id} title={s.id === here ? lib.space.name : s.name} text={s.id === here ? "Current Space" : null}>
            {s.id !== here && <><Small onClick={() => A.switchSpace(s.id)}>Switch</Small><Small danger disabled={count(s.id) > 0} title={count(s.id) ? "Move or delete its documents first" : "Delete this empty Space"} onClick={() => A.deleteSpace(s.id)}>Delete</Small></>}
          </Option>
        ))}
        <Option title="New Space"><Small onClick={A.createSpace}>Create…</Small></Option>
      </Group>
    </>
  );
}

export function DailyPane() {
  const s = useSettings(), lib = useStore((x) => x.library);
  const byTitle = (list) => [...list].sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
  const docs = [...byTitle(ownTemplates(lib)).map((m) => [m.id, `${titleOf(m)} (template)`]), ...byTitle(liveDocs(lib).filter((m) => !m.dailyDate)).slice(0, TEMPLATE_CHOICES).map((m) => [m.id, titleOf(m)])];
  return (
    <>
      <Group title="Daily notes" note="Daily notes are always in Calendar and Quick Open. Ctrl+Shift+D opens today's note; there is never more than one note per day.">
        <Toggle name="showDailyNotes" title="Show daily notes in All Docs and folders" />
        <Option title="Template for new daily notes"><Choice label="Template for new daily notes" value={s.dailyTemplateId ?? ""} options={[["", "None (empty note)"], ...docs]} onChange={(v) => setSettings({ dailyTemplateId: v || null })} /></Option>
      </Group>
      <Group title="Reminders" note="Local notifications on this computer only, while Draft is open. What came up while it was closed is shown at the next start, for up to a day.">
        <Toggle name="reminders" title="Remind me when tasks are due" />
        <Option title="Time for tasks with only a date"><Choice label="Time for tasks with only a date" value={String(s.reminderHour)} options={HOURS.map(hour)} onChange={(v) => setSettings({ reminderHour: Number(v) })} /></Option>
      </Group>
      <Group title="Calendar">
        <Option title="Week starts on"><Choice label="Week starts on" value={String(s.weekStart)} options={[["0", "System setting"], ["1", "Sunday"], ["2", "Monday"]]} onChange={(v) => setSettings({ weekStart: Number(v) })} /></Option>
        <Option title="A new day starts at" text="Before this hour, Today still means the previous day."><Choice label="A new day starts at" value={String(s.dayStartHour)} options={DAY_STARTS.map(hour)} onChange={(v) => setSettings({ dayStartHour: Number(v) })} /></Option>
      </Group>
    </>
  );
}

function TagList() {
  const lib = useStore((s) => s.library), index = useStore((s) => s.index), { tagColors } = lib.settings;
  const tags = tagCounts(index, new Set(liveDocs(lib).map((m) => m.id)));
  const reset = (tag) => setSettings({ tagColors: Object.fromEntries(Object.entries(tagColors).filter(([k]) => k !== tag.toLowerCase())) });
  return (
    <Group title="Tags in this Space">
      {tags.map(({ tag, count }) => <Option key={tag} title={`#${tag}`} text={`${count} block${count === 1 ? "" : "s"}`}><i className="dot" style={{ background: tagColor(tag, lib.settings) }} />{tagColors[tag.toLowerCase()] && <Small onClick={() => reset(tag)}>Default Color</Small>}<Small onClick={() => openView({ kind: "tag", tag })}>Show</Small></Option>)}
      {!tags.length && <p className="fact dim">No tags yet. Type # and a word in any document.</p>}
    </Group>
  );
}
export function TagsPane() {
  const { tagRules: r } = useSettings(), [custom, setCustom] = useState(r.custom.join(", "));
  const set = async (patch) => { setSettings({ tagRules: { ...getState().library.settings.tagRules, ...patch } }); await rebuildIndex(); };
  const save = () => set({ custom: custom.split(",").map((x) => x.replace(/^[#\s]+|[#\s]+$/g, "")).filter(Boolean) });
  return (
    <>
      <Group title="Words that are not tags">
        <Option title="Ignore color codes" text="Such as #fff and #a1b2c3"><Switch label="Ignore color codes" on={r.ignoreHex} onChange={(ignoreHex) => set({ ignoreHex })} /></Option>
        <Option title="Ignore numbers" text="Such as #1 and #2026"><Switch label="Ignore numbers" on={r.ignoreNumeric} onChange={(ignoreNumeric) => set({ ignoreNumeric })} /></Option>
        <form className="option" onSubmit={(e) => { e.preventDefault(); save(); }}><div><input className="text-input" value={custom} placeholder="Also ignore (comma separated, e.g. todo, wip)" aria-label="Custom words to ignore" onInput={(e) => setCustom(e.currentTarget.value)} onBlur={save} /></div><button type="submit" className="button small">Save</button></form>
      </Group>
      <TagList />
    </>
  );
}

export function TemplatesPane() {
  const lib = useStore((s) => s.library), own = ownTemplates(lib).sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
  const remove = async (m) => { if (await confirm({ title: `Delete the template “${titleOf(m)}”?`, text: "Documents made from it stay. This cannot be undone.", action: "Delete", danger: true })) A.deleteTemplate(m.id); };
  return (
    <>
      <Group title="Your templates" note="Open a document, then Info → Actions → Save as Template.">
        {own.map((m) => <Option key={m.id} title={titleOf(m)} text={m.template}><Small onClick={() => openDoc(m.id)}>Edit</Small><Small danger onClick={() => remove(m)}>Delete</Small></Option>)}
        {!own.length && <p className="fact dim">None yet.</p>}
      </Group>
      <Group title="Built in">
        {BUILT_IN_TEMPLATES.map((t) => <Option key={t.id} title={t.title} text={t.category} />)}
        <Option title="Start from a template"><Small onClick={() => setState({ overlay: { kind: "templates" } })}>New from Template…</Small></Option>
      </Group>
    </>
  );
}

export function AdvancedPane() {
  return (
    <>
      <Group title="Online (off by default)" note="Draft works fully offline. These send your search words or the pasted address to that website, only when you use them.">
        <Toggle name="onlineImageSearch" title="Search openly licensed images" text="Openverse, from the backdrop picker" />
        <Toggle name="linkPreviews" title="Previews for pasted web links" />
      </Group>
      <Group title="Index" note="Links, tags and tasks are kept in index/index.json, built from your documents. Rebuilding never changes a document.">
        <Option title="Rebuild the index"><Small onClick={async () => { if (await rebuildIndex(true)) toast("Index rebuilt"); }}>Rebuild</Small></Option>
      </Group>
    </>
  );
}
