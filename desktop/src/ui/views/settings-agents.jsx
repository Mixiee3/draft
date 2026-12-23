// Settings › Agents: how to connect one, what each may do, what they did.
import { useEffect, useState } from "preact/hooks";
import { permissionOf } from "../../core/agents/edits.js";
import { relativeTime } from "../../core/days.js";
import { reviewWaiting, undoAgentChange } from "../actions/agents.js";
import { attempt, confirm, toast } from "../actions/feedback.js";
import { setSettings } from "../actions/save.js";
import { getState, useSettings, useStore } from "../store.js";
import { Switch } from "../widgets.jsx";

const RIGHTS = [["read", "Read notes", null], ["propose", "Propose changes", "Edits, new notes and renames, shown for review"], ["destructive", "Destructive changes", "Deleting blocks, replacing a whole note, moving notes"]];
const Line = ({ title, text, children }) => <div className="option"><div><b>{title}</b>{text && <p>{text}</p>}</div>{children}</div>;
const quote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : getState().platform === "win32" ? `"${s}"` : `'${s.replaceAll("'", "'\\''")}'`);
const assign = (env) => Object.entries(env).map(([k, v]) => `${k}=${v}`).join(" ");

function commandsFor({ command, args, env }) {
  const run = [command, ...args].map(quote).join(" ");
  return [
    ["Claude Code", `claude mcp add draft --scope user -e ${assign(env)} -- ${run}`],
    ["Codex", `codex mcp add draft --env ${assign(env)} -- ${run}`],
    ["Other apps (JSON)", JSON.stringify({ mcpServers: { draft: { command, args, env } } }, null, 2)],
  ];
}
function Connect() {
  const [server, setServer] = useState(null);
  useEffect(() => { attempt("Could not prepare the server", window.draft.agentServer).then(setServer); }, []);
  const copy = (text) => attempt("Could not copy", async () => { await window.draft.copy(text); toast("Copied"); });
  return <><h5>Connect an agent</h5><div className="sheet">{server && commandsFor(server).map(([name, text]) => <div key={name}><Line title={name}><button type="button" className="button small" onClick={() => copy(text)}>Copy</button></Line><pre className="command">{text}</pre></div>)}</div></>;
}

function setRight(client, right, on) {
  const { settings } = getState().library, next = { ...permissionOf(settings, client), [right]: on };
  setSettings({ agentPermissions: { ...settings.agentPermissions, [client]: next } });
}
function Clients({ names }) {
  const settings = useSettings();
  return (
    <>
      <h5>Connected agents</h5>
      <div className="sheet">{names.map((n) => <div key={n} role="group" aria-label={`Permissions for ${n}`}><b className="client">{n}</b>{RIGHTS.map(([id, label, text]) => <Line key={id} title={label} text={text}><Switch label={`${label} for ${n}`} on={permissionOf(settings, n)[id] === true} onChange={(on) => setRight(n, id, on)} /></Line>)}</div>)}{!names.length && <Line title="No agent has connected yet" />}</div>
      <p className="panel-note">Nothing changes until you press Apply in a review. Destructive also lets an agent propose deleting, replacing or moving notes. The name is what the agent calls itself.</p>
    </>
  );
}

export function AgentsPane() {
  const { waiting, undo } = useStore((s) => s.agents), docs = useStore((s) => s.library.docs), settings = useSettings(), [activity, setActivity] = useState([]);
  useEffect(() => { attempt("Could not read the activity", window.draft.agentActivity).then((a) => setActivity(a ?? [])); }, [waiting]);
  const names = [...new Set([...Object.keys(settings.agentPermissions ?? {}), ...activity.map((a) => a.client)])].sort();
  const clear = async () => { if (await confirm({ title: "Clear the agent activity?", text: "Only this list is removed.", action: "Clear" })) await attempt("Could not clear it", async () => { await window.draft.agentClearActivity(); setActivity([]); }); };
  return (
    <>
      <p className="panel-note">Agents such as Claude Code can read your notes on this computer and propose changes. What an agent reads is sent to the service it uses.</p>
      {(waiting > 0 || undo) && <div className="sheet">{waiting > 0 && <Line title={`${waiting} change${waiting === 1 ? "" : "s"} to review`}><button type="button" className="button small" onClick={reviewWaiting}>Review</button></Line>}{undo && <Line title="Last applied change" text={undo.text}><button type="button" className="button small" onClick={undoAgentChange}>Undo</button></Line>}</div>}
      <Connect /><Clients names={names} />
      <h5>Recent activity</h5>
      <div className="sheet">{activity.map((a, i) => <Line key={i} title={`${a.client}: ${a.tool.replace(/^draft_/, "").replaceAll("_", " ")}`} text={docs[a.document]?.title}><span className="faint">{relativeTime(a.time)}</span></Line>)}{!activity.length && <Line title="Nothing yet" />}</div>
      {activity.length > 0 && <button type="button" className="button small under-sheet" onClick={clear}>Clear activity</button>}
    </>
  );
}
