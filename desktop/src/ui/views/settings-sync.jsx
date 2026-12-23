// Settings › Sync: choose the shared folder, share the key, see how it goes.
import { useState } from "preact/hooks";
import { useStore } from "../store.js";
import { attempt, toast } from "../actions/feedback.js";
import { allowDeletion, startSync, stopSync, syncNow } from "../actions/sync.js";

const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const Line = ({ title, text, children }) => <div className="option"><div><b>{title}</b>{text && <p>{text}</p>}</div>{children}</div>;

const saveCompanion = () => attempt("Could not save the file", async () => { if (await window.draft.syncCompanion()) toast("Saved. The first lines of the file say how to use it."); });
const Companion = () => <Line title="Draft on a Mac" text="Draft for Mac has no sync of its own yet. This small program syncs its vault with the shared folder. It needs Node 20 or newer."><button type="button" className="button small" onClick={saveCompanion}>Save Companion…</button></Line>;

function Setup() {
  const [picked, setPicked] = useState(null), [key, setKey] = useState(""), [busy, setBusy] = useState(false);
  const choose = () => attempt("Could not open the folder", async () => { const p = await window.draft.syncPickFolder(); if (p) setPicked(p); });
  const start = async () => { setBusy(true); await attempt("Could not turn on sync", () => startSync(picked.folder, picked.exists ? key : null)); setBusy(false); };
  return (
    <>
      <h5>Sync with your other computers</h5>
      <div className="sheet">
        <Line title="Shared folder" text={picked?.folder ?? "A folder that Syncthing, Dropbox, Nextcloud or a similar tool keeps the same on your computers."}><button type="button" className="button small" onClick={choose}>Choose…</button></Line>
        {picked?.exists && <Line title="Sync key" text="This folder already holds a sync. Copy the key from the computer that made it."><input className="text-input key" value={key} placeholder="XXXXX-XXXXX-…" aria-label="Sync key" spellcheck={false} onInput={(e) => setKey(e.currentTarget.value)} /></Line>}
        {picked && <Line title={picked.exists ? "Join this sync" : "Start a new sync here"} text={picked.exists ? "Notes from both sides are kept." : "You get a key for your other computers."}><button type="button" className="button small primary" disabled={busy || (picked.exists && !key.trim())} onClick={start}>{picked.exists ? "Join" : "Start"}</button></Line>}
        <Companion />
      </div>
      <p className="panel-note">Notes are encrypted before they reach the folder, so whoever stores it cannot read them. Do not put the vault itself into a synced folder.</p>
    </>
  );
}

function Running({ sync }) {
  const [shown, setShown] = useState(false);
  const copy = () => attempt("Could not copy", async () => { await window.draft.copy(sync.key); toast("Sync key copied"); });
  const state = sync.busy ? "Syncing…" : sync.error ? sync.error : sync.waiting?.length ? `Waiting for files from ${sync.waiting.join(", ")}.` : sync.at ? `Up to date, checked at ${time(sync.at)}.` : "Starting…";
  return (
    <>
      <h5>Sync</h5>
      <div className="sheet">
        <Line title={sync.error ? "Sync stopped" : "Sync is on"} text={state}>{sync.stopped && <button type="button" className="button small" onClick={allowDeletion}>Delete Everywhere…</button>}<button type="button" className="button small" disabled={sync.busy} onClick={() => syncNow()}>Sync Now</button></Line>
        <Line title="Shared folder" text={sync.folder} />
        <Line title="Sync key" text={shown ? sync.key : "Needed on every other computer. Anyone with this key and the folder can read your notes."}><button type="button" className="button small" onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button><button type="button" className="button small" onClick={copy}>Copy</button></Line>
        {(sync.devices ?? []).map((d) => <Line key={d.id} title={d.name} text={`Last change ${new Date(d.at).toLocaleString()}`} />)}
        <Companion />
        {sync.missing > 0 && <Line title="Attachments" text={`${sync.missing} not here yet.`} />}
      </div>
      <button type="button" className="button small under-sheet" onClick={stopSync}>Turn Off Sync…</button>
      <p className="panel-note">Different blocks edited on two computers are combined. If the same block was changed on both, the newer text stays and both versions are kept in the document's history.</p>
    </>
  );
}
export function SyncPane() { const sync = useStore((s) => s.sync); return sync.on ? <Running sync={sync} /> : <Setup />; }
