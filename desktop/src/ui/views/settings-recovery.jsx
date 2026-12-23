// Settings › Recovery: check and repair the vault, its attachments, its backups and updates of its format.
import { useEffect, useState } from "preact/hooks";
import { relativeTime } from "../../core/days.js";
import { getState, setState, useStore } from "../store.js";
import { attempt, confirm, toast } from "../actions/feedback.js";
import { changeVault, saveFirst, undoChange } from "../actions/recovery.js";
import { rebuildIndex } from "../actions/save.js";
import { openDoc } from "../actions/tabs.js";
import { Icon } from "../icons.jsx";
import { cx, Segmented } from "../widgets.jsx";
import { Attachments, Backups, Migration } from "./recovery-tabs.jsx";
import { translated } from "../i18n.js";
import { Fact, Group, Option, Small } from "./settings-parts.jsx";

const api = window.draft, SEVERITY = { critical: "Critical", warning: "Warning", info: "Tidy-up" }, SHOWN = 200, FILES_SHOWN = 4;
const plural = (n) => `${n} problem${n === 1 ? "" : "s"}`;
export const Severity = ({ of }) => <small className={cx("severity", of)}>{SEVERITY[of]}</small>;

function Issue({ issue, chosen, toggle }) {
  const known = useStore((s) => issue.docId && issue.kind !== "docMissing" && s.library?.docs[issue.docId]);
  return <label className="option issue">{issue.repair ? <input type="checkbox" checked={chosen} aria-label={`Repair: ${translated(issue.title)}`} onChange={toggle} /> : <Icon name="info" size={14} />}<div><b>{translated(issue.title)}</b><p>{translated(issue.detail)}</p><p className="repair">{issue.repair ? `Repair: ${translated(issue.repair)}` : "No automatic repair. Draft leaves this as it is."}</p></div>{known && <Small onClick={() => openDoc(issue.docId)}>Open</Small>}<Severity of={issue.severity} /></label>;
}

/** The exact list of changes, shown before anything is written. */
export function Plan({ plan, title = "Repair preview", action, busy, onRun, onCancel }) {
  const { files, steps, skipped = [] } = plan, more = files.length - FILES_SHOWN;
  return (
    <div className="plan"><h5>{title}</h5>
      <div className="sheet issues">{steps.map((s) => <p key={s} className="fact"><Icon name="restore" size={14} /><span>{translated(s)}</span></p>)}{skipped.map((s) => <p key={s} className="fact dim"><Icon name="minusCircle" size={14} /><span>Left as it is: {translated(s)}</span></p>)}</div>
      <p className="panel-note">Before writing, Draft copies the files this touches to the backups folder. After writing it checks the vault again; if anything is wrong, every file is put back and nothing changes.{files.length > 0 && ` Files: ${files.slice(0, FILES_SHOWN).join(", ")}${more > 0 ? ` and ${more} more` : ""}`}</p>
      <div className="row-buttons"><button type="button" className="button" onClick={onCancel}>Cancel</button><button type="button" className="button primary" disabled={busy || !steps.length} onClick={onRun}>{action}</button></div>
    </div>
  );
}

export function VaultCheck({ start = false }) {
  const [report, setReport] = useState(null), [chosen, setChosen] = useState(new Set()), [busy, setBusy] = useState(false), [plan, setPlan] = useState(null);
  const run = async (what, work) => { setBusy(true); await attempt(what, work); setBusy(false); };
  const check = () => run("Could not check the vault", async () => {
    await saveFirst();
    const found = await api.checkVault();
    setPlan(null);
    setReport(found);
    setChosen(new Set(found.issues.filter((i) => i.repair && i.severity !== "info").map((i) => i.id)));
  });
  useEffect(() => { if (start) check(); }, []);
  const toggle = (id) => setChosen((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });
  const review = () => run("Could not plan the repair", async () => setPlan({ ...(await api.previewRepair([...chosen])), run: () => api.repairVault([...chosen]) }));
  const reviewRebuild = () => run("Could not plan the repair", async () => {
    await saveFirst();
    const next = await api.previewRebuild();
    if (next.steps.length) setPlan({ ...next, rebuild: true, run: api.rebuildLibrary }); else toast("library.json already matches your notes.");
  });
  const apply = () => run("Could not repair", () => changeVault(plan.run, plan.rebuild ? "Rebuilt library.json from your notes. A backup was made first." : `Repaired ${plural(plan.steps.length)}. A backup was made first.`));
  const clean = report && !report.issues.length;
  return (
    <>
      <Group title="Vault Check" note="Checking only reads your vault. Nothing changes until you review a repair and confirm it; the files it touches are copied to backups/ first, and Undo puts them back.">
        <Option title={clean ? "No problems" : report ? `${report.issues.length} finding${report.issues.length === 1 ? "" : "s"}` : "Check Vault"} text={clean ? `Everything is in order. ${report.notes} notes and ${report.assets} attachments checked.` : report ? `${report.notes} notes and ${report.assets} attachments checked.` : "Looks for damaged or missing notes, repeated ids, broken links and pages, missing or unused attachments, a damaged index and interrupted changes."}><Small disabled={busy} onClick={check}>{busy ? "Working…" : report ? "Check Again" : "Check Vault"}</Small></Option>
      </Group>
      {plan ? <Plan plan={plan} busy={busy} action={plan.rebuild ? "Rebuild" : `Repair ${plural(plan.steps.length)}`} onRun={apply} onCancel={() => setPlan(null)} /> : report?.issues.length > 0 && (
        <><div className="sheet under-sheet issues">{report.issues.slice(0, SHOWN).map((i) => <Issue key={i.id} issue={i} chosen={chosen.has(i.id)} toggle={() => toggle(i.id)} />)}</div>
          {report.issues.length > SHOWN && <p className="panel-note">and {report.issues.length - SHOWN} more</p>}
          <button type="button" className="button primary under-sheet" disabled={busy || !chosen.size} onClick={review}>Review Repair…</button></>
      )}
      <Group title="Rebuild" note="Both start from your note files. Rebuilding the library keeps every note's folder, Space, star, nesting and unknown fields; it only adds notes the library is missing and refreshes titles and counts.">
        <Option title="Rebuild library.json from notes" text="Shows the exact difference first; backed up and undoable."><Small disabled={busy} onClick={reviewRebuild}>Review…</Small></Option>
        {getState().library && <Option title="Rebuild search and link index" text="Search, backlinks, tags and tasks are rebuilt from your notes. Nothing in a note changes."><Small onClick={async () => { if (await rebuildIndex(true)) toast("Rebuilt the search and link index from your notes."); }}>Rebuild</Small></Option>}
      </Group>
    </>
  );
}

function LastRepair() {
  const [last, setLast] = useState(null);
  useEffect(() => { attempt("Could not read the backups", api.lastRepair).then(setLast); }, []);
  const undo = async () => { if (await confirm({ title: "Undo the last repair?", text: `The files it changed go back to how they were ${relativeTime(last.at)}. Their current contents are kept in the vault’s backups folder.`, action: "Undo Repair", danger: true })) undoChange(last.name); };
  return last && <div className="sheet under-sheet"><Option title="Last repair" text={`${last.summary}, ${relativeTime(last.at)}`}><Small onClick={undo}>Undo…</Small></Option></div>;
}

const SHOW = { label: "Show", run: () => attempt("Could not open the folder", api.showMade) };
export function BackupArchive() {
  const [busy, setBusy] = useState(false);
  const run = async (what, work) => { setBusy(true); await attempt(what, work); setBusy(false); };
  const create = () => run("Could not create the backup", async () => { await saveFirst(); const made = await api.createArchive(); if (made) toast(`Backup saved: ${made.count} files`, SHOW); });
  const restore = () => run("Could not restore", async () => { const r = await api.restoreArchive(); if (r) toast(`Restored ${r.notes} notes into ${r.dir}${r.problems ? `. The check found ${plural(r.problems)}.` : ""}`, SHOW); });
  return (
    <Group title="Backup archive" note="One .zip with every note, attachment, version and backup, your settings, and a checksum for each file. It is not encrypted. Restoring puts it in a new folder and checks it; it never writes over your vault.">
      <Option title="Create Backup Archive" text="Draft for Mac can restore it too."><Small disabled={busy} onClick={create}>Create…</Small></Option>
      <Option title="Restore and Check an Archive" text="Extracts into a new folder and runs Vault Check on it."><Small disabled={busy} onClick={restore}>Choose…</Small></Option>
    </Group>
  );
}

const TABS = [{ id: "check", label: "Check & Repair" }, { id: "assets", label: "Attachments" }, { id: "backups", label: "Backups" }, { id: "migration", label: "Migration" }];
export function RecoveryPane() {
  const tab = useStore((s) => s.recoveryTab), checkNow = useStore((s) => s.checkNow), readOnly = useStore((s) => s.readOnly), safeMode = useStore((s) => s.safeMode);
  useEffect(() => { if (checkNow) setState({ checkNow: false }); }, []);
  return (
    <>
      {readOnly && <Group title={safeMode ? "Safe Mode" : "Read-only"}><Fact icon="lock">{readOnly}</Fact></Group>}
      <Segmented label="Recovery section" value={tab} options={TABS} onChange={(recoveryTab) => setState({ recoveryTab })} />
      {tab === "assets" ? <Attachments /> : tab === "backups" ? <><Backups /><BackupArchive /></> : tab === "migration" ? <Migration /> : <><VaultCheck start={checkNow} /><LastRepair /></>}
    </>
  );
}
