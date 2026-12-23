// Settings › Recovery: check the vault, repair it, and whole-vault backup archives. The start screen shows the check too when notes can't be opened.
import { useEffect, useState } from "preact/hooks";
import { relativeTime } from "../../core/days.js";
import { getState, setState } from "../store.js";
import { attempt, confirm, toast } from "../actions/feedback.js";
import { flushAll } from "../actions/save.js";
import { syncSettled } from "../actions/sync.js";
import { Icon } from "../icons.jsx";
import { cx } from "../widgets.jsx";

const api = window.draft, SEVERITY = { critical: "Critical", warning: "Warning", info: "Tidy-up" }, SHOWN = 200;
const AFTER = "draft-after-reload";
const Option = ({ title, text, children }) => <div className="option"><div><b>{title}</b>{text && <p>{text}</p>}</div>{children}</div>;
const saveFirst = async () => { if (getState().library && !(await flushAll())) throw new Error("Your last changes could not be saved yet."); };

/** Changes files while the page writes nothing: neither its own saves nor a sync round may cross a repair. */
async function whileFrozen(work) {
  await saveFirst();
  const { readOnly } = getState();
  setState({ readOnly: "Draft is repairing your notes." });
  try { await syncSettled(); return await work(); } catch (e) { setState({ readOnly }); throw e; }
}
/** The files changed underneath the page, so it starts again and then says what happened. */
async function reload(message) { sessionStorage.setItem(AFTER, JSON.stringify(message)); await api.reload(); }
export function tellAfterReload() {
  const text = sessionStorage.getItem(AFTER);
  sessionStorage.removeItem(AFTER);
  if (!text) return;
  const { message, undo } = JSON.parse(text);
  toast(message, undo ? { label: "Undo", run: () => undoRepair(undo) } : null);
}
const undoRepair = (name) => attempt("Could not undo the repair", () => whileFrozen(async () => { await api.undoRepair(name); await reload({ message: "The files from before the repair are back." }); }));
async function askUndo(last) {
  if (await confirm({ title: "Undo the last repair?", text: `The files it changed go back to how they were ${relativeTime(last.at)}. Their current contents are kept in the vault’s backups folder.`, action: "Undo Repair", danger: true })) undoRepair(last.name);
}

function Issue({ issue, chosen, toggle }) {
  return <label className="option issue">{issue.repair ? <input type="checkbox" checked={chosen} aria-label={`Repair: ${issue.title}`} onChange={toggle} /> : <Icon name="info" size={14} />}<div><b>{issue.title}</b><p>{issue.detail}</p><p className="repair">{issue.repair ?? "Nothing safe to do automatically."}</p></div><small className={cx("severity", issue.severity)}>{SEVERITY[issue.severity]}</small></label>;
}

export function VaultCheck() {
  const [report, setReport] = useState(null), [chosen, setChosen] = useState(new Set()), [busy, setBusy] = useState(false);
  const run = async (what, work) => { setBusy(true); await attempt(what, work); setBusy(false); };
  const check = () => run("Could not check the vault", async () => {
    await saveFirst();
    const found = await api.checkVault();
    setReport(found);
    setChosen(new Set(found.issues.filter((i) => i.repair && i.kind !== "assetUnused").map((i) => i.id)));
  });
  const toggle = (id) => setChosen((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });
  const repair = async () => {
    const n = chosen.size;
    if (!(await confirm({ title: `Repair ${n} problem${n === 1 ? "" : "s"}?`, text: "Every file that changes is copied to the vault’s backups folder first. If anything goes wrong, all of them are put back.", action: "Repair" }))) return;
    await run("Could not repair", () => whileFrozen(async () => {
      const undo = await api.repairVault([...chosen]);
      await reload(undo ? { message: `${n} problem${n === 1 ? "" : "s"} repaired`, undo } : { message: "There was nothing to change." });
    }));
  };
  const clean = report && !report.issues.length;
  return (
    <>
      <h5>Vault check</h5>
      <div className="sheet"><Option title={clean ? "No problems found" : report ? `${report.issues.length} finding${report.issues.length === 1 ? "" : "s"}` : "Look for damaged or missing files"} text={report ? `Notes checked: ${report.notes}. Attachments: ${report.assets}.` : "Reads every note and attachment. Nothing is changed."}><button type="button" className="button small" disabled={busy} onClick={check}>{busy ? "Working…" : report ? "Check Again" : "Check Now"}</button></Option></div>
      {report?.issues.length > 0 && <><div className="sheet under-sheet issues">{report.issues.slice(0, SHOWN).map((i) => <Issue key={i.id} issue={i} chosen={chosen.has(i.id)} toggle={() => toggle(i.id)} />)}</div>{report.issues.length > SHOWN && <p className="panel-note">and {report.issues.length - SHOWN} more</p>}<button type="button" className="button primary under-sheet" disabled={busy || !chosen.size} onClick={repair}>Repair {chosen.size}…</button></>}
    </>
  );
}

export function RecoveryPane() {
  const [last, setLast] = useState(null), [busy, setBusy] = useState(false);
  useEffect(() => { attempt("Could not read the backups", api.lastRepair).then(setLast); }, []);
  const run = async (what, work) => { setBusy(true); await attempt(what, work); setBusy(false); };
  const create = () => run("Could not create the backup", async () => { await saveFirst(); const made = await api.createArchive(); if (made) toast(`Backup saved: ${made.count} files`); });
  const restore = () => run("Could not restore", async () => { const r = await api.restoreArchive(); if (r) toast(`Restored ${r.notes} notes into ${r.dir}${r.problems ? `. The check found ${r.problems} problem${r.problems === 1 ? "" : "s"}.` : ""}`); });
  return (
    <>
      <VaultCheck />
      {last && <div className="sheet under-sheet"><Option title="Last repair" text={`${last.summary}, ${relativeTime(last.at)}`}><button type="button" className="button small" onClick={() => askUndo(last)}>Undo…</button></Option></div>}
      <h5>Backup archive</h5>
      <div className="sheet">
        <Option title="Back up everything" text="Notes, attachments, versions and settings in one .zip with a checksum for every file. Draft for Mac can restore it too."><button type="button" className="button small" disabled={busy} onClick={create}>Create…</button></Option>
        <Option title="Restore and check an archive" text="Unpacks into a new folder and checks every file. Your current notes are not touched."><button type="button" className="button small" disabled={busy} onClick={restore}>Choose…</button></Option>
      </div>
      <p className="panel-note">Earlier versions of one document are in its Version History (Ctrl+Alt+Y). The archive is not encrypted.</p>
    </>
  );
}
