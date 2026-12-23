// Settings: a section list in the rail and one page of options.
import { setState, useStore } from "../store.js";
import { goBack } from "../actions/tabs.js";
import { cx, IconButton } from "../widgets.jsx";
import { RailTop, Row } from "../rail.jsx";
import { AboutPane, DataPane, StatsPane, UpdatesPane } from "./settings-about.jsx";
import { AgentsPane } from "./settings-agents.jsx";
import { AssistantPane } from "./settings-assistant.jsx";
import { AdvancedPane, Appearance, DailyPane, EditorPane, SpacePane, TagsPane, TemplatesPane } from "./settings-general.jsx";
import { HelpPane } from "./settings-help.jsx";
import { PrivacyPane } from "./settings-privacy.jsx";
import { RecoveryPane } from "./settings-recovery.jsx";
import { SyncPane } from "./settings-sync.jsx";

const PANES = [
  ["appearance", "Appearance", "palette", Appearance], ["editor", "Editor", "cursor", EditorPane], ["space", "Space", "layers", SpacePane], ["daily", "Daily Notes & Tasks", "calendar", DailyPane],
  ["tags", "Tags", "hash", TagsPane], ["templates", "Templates", "template", TemplatesPane], ["sync", "Sync", "sync", SyncPane], ["assistant", "Assistant", "effects", AssistantPane], ["agents", "Agents (MCP)", "bot", AgentsPane],
  ["advanced", "Advanced", "sliders", AdvancedPane], ["data", "Data & Storage", "drive", DataPane], ["recovery", "Recovery", "restore", RecoveryPane], ["privacy", "Privacy", "lock", PrivacyPane],
  ["updates", "Updates", "download", UpdatesPane], ["help", "Help", "help", HelpPane], ["stats", "Stats", "stats", StatsPane], ["about", "About Draft", "info", AboutPane],
];

export function SettingsRail() {
  const pane = useStore((s) => s.settingsPane);
  return <><RailTop /><div className="settings-title"><IconButton icon="back" label="Back" onClick={goBack} /><b>Settings</b></div><nav className="rail-scroll">{PANES.map(([id, label, icon]) => <Row key={id} icon={icon} label={label} active={pane === id} onOpen={() => setState({ settingsPane: id })} />)}</nav></>;
}
export function SettingsScreen() {
  const pane = useStore((s) => s.settingsPane), [, title, , Content] = PANES.find(([id]) => id === pane);
  return <div className="settings"><div><div className="settings-tabs">{PANES.map(([id, label]) => <button key={id} type="button" className={cx(pane === id && "on")} onClick={() => setState({ settingsPane: id })}>{label}</button>)}</div><h1>{title}</h1><Content key={pane} /></div></div>;
}
