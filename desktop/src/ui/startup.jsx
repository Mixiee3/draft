// What stands between the user and their notes at launch: a damaged library, or a session that ended badly (RecoveryView.swift).
import { useState } from "preact/hooks";
import { setState, useStore } from "./store.js";
import { attempt } from "./actions/feedback.js";
import { changeVault } from "./actions/recovery.js";
import { openReport, restartSafe, showLog } from "./actions/support.js";
import { Icon } from "./icons.jsx";
import { Plan, Severity } from "./views/settings-recovery.jsx";
import { dateTime, showSettings, Small } from "./views/settings-parts.jsx";
import { translated } from "./i18n.js";

const api = window.draft;
export function StartupRecovery({ issues }) {
  const [plan, setPlan] = useState(null), [busy, setBusy] = useState(false), ids = issues.filter((i) => i.repair).map((i) => i.id);
  const run = async (what, work) => { setBusy(true); await attempt(what, work); setBusy(false); };
  const review = () => run("Could not plan the recovery", async () => setPlan(await api.previewRepair(ids)));
  const recover = () => run("Could not recover", () => changeVault(() => api.repairVault(ids), "Recovered. The files from before are in backups/."));
  const readOnly = () => run("Could not open your notes", async () => { await api.openReadOnly(); await api.reload(); });
  return (
    <div className="startup">
      <Icon name="warning" size={30} />
      <h1>Draft found a problem before opening your notes</h1>
      <p>Nothing has been changed. Your notes are separate files and the originals are kept. Choose how to continue.</p>
      {plan ? <Plan title="Recovery preview" plan={plan} busy={busy} action="Recover" cancel="Back" onRun={recover} onCancel={() => setPlan(null)} /> : (
        <>
          <h5>What happened</h5>
          <div className="sheet issues">{issues.map((i) => <div key={i.id} className="option issue"><Severity of={i.severity} /><div><b>{translated(i.title)}</b><p>{translated(i.detail)}</p>{i.repair && <p className="repair">Recovery: {translated(i.repair)}</p>}</div></div>)}</div>
          <div className="row-buttons"><button type="button" className="button" onClick={() => attempt("Could not open the folder", api.revealVault)}>Show Data Folder</button><button type="button" className="button" disabled={busy} onClick={readOnly}>Open Read-Only</button><button type="button" className="button primary" disabled={busy || !ids.length} onClick={review}>Review Recovery…</button></div>
        </>
      )}
    </div>
  );
}

export function CrashCard() {
  const crash = useStore((s) => s.crash), dismiss = () => setState({ crash: null });
  if (!crash) return null;
  const text = crash.lastSaveAt ? `Your notes were last saved ${dateTime(crash.lastSaveAt)}. Draft saves half a second after you stop typing, so at most the last moment of typing can be missing. Versions and backups are untouched.` : "Nothing was saved in that session. Versions and backups are untouched.";
  return (
    <section className="crash" role="alert">
      <h3><Icon name="warning" size={16} /> Draft quit unexpectedly last time</h3><p>{text}</p>
      <div className="row-buttons"><Small primary onClick={() => { dismiss(); showSettings("recovery", { recoveryTab: "check", checkNow: true }); }}>Check Vault</Small><Small onClick={() => restartSafe({ ask: false })}>Restart in Safe Mode</Small><Small onClick={showLog}>View Log</Small><Small onClick={openReport}>Report a Problem…</Small><Small onClick={dismiss}>Dismiss</Small></div>
    </section>
  );
}
