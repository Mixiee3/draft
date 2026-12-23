// Settings › About › Updates: a check the user asks for, or once a day when turned on.
import { useState } from "preact/hooks";
import { useSettings } from "../store.js";
import { attempt } from "../actions/feedback.js";
import { checkUpdate, openDownload } from "../actions/reminders.js";
import { setSettings } from "../actions/save.js";
import { Switch } from "../widgets.jsx";

export function UpdatesGroup() {
  const on = useSettings().updateChecks, [found, setFound] = useState(undefined), [busy, setBusy] = useState(false);
  const check = async () => { setBusy(true); setFound(undefined); await attempt("Could not check for updates", async () => setFound(await checkUpdate())); setBusy(false); };
  return (
    <><h5>Updates</h5><div className="sheet">
      <div className="option"><div><b>{found ? `Draft ${found.version} is available` : found === null ? "You have the newest version" : "Check for updates"}</b><p>{found ? "Open its page, download the installer and run it. Your notes stay." : "Asks GitHub which versions exist. Nothing about you or your notes is sent."}</p></div>{found ? <button type="button" className="button small primary" onClick={() => openDownload(found)}>Open Download Page</button> : <button type="button" className="button small" disabled={busy} onClick={check}>{busy ? "Checking…" : "Check Now"}</button>}</div>
      <div className="option"><div><b>Check once a day</b><p>Off unless you turn it on.</p></div><Switch label="Check once a day" on={on} onChange={(updateChecks) => setSettings({ updateChecks })} /></div>
    </div></>
  );
}
