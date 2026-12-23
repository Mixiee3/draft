// Settings › Recovery: the attachment browser, the backup browser and the check of format updates (RecoveryView.swift).
import { useEffect, useState } from "preact/hooks";
import { titleOf } from "../../core/library.js";
import { DOC_SCHEMA, LIBRARY_SCHEMA } from "../../core/model.js";
import { sizeText } from "../../core/text.js";
import { assetURL } from "../../editor/schema.js";
import { useStore } from "../store.js";
import { attempt, confirm, toast } from "../actions/feedback.js";
import { restoreVersion } from "../actions/library.js";
import { changeVault, saveFirst, undoChange } from "../actions/recovery.js";
import { Icon } from "../icons.jsx";
import { cx, Segmented } from "../widgets.jsx";
import { Plan } from "./settings-recovery.jsx";
import { dateOnly, dateTime, Fact, Group, Option, Small } from "./settings-parts.jsx";
import { translated } from "../i18n.js";

const api = window.draft, FILES_SHOWN = 300, BACKUPS_SHOWN = 400, USERS_SHOWN = 3, NAMED = 6;
const total = (items) => sizeText(items.reduce((n, i) => n + i.bytes, 0));
const useDocTitle = () => { const docs = useStore((s) => s.library.docs); return (id) => (docs[id] ? titleOf(docs[id]) : id); };

/* ---------- Attachments ---------- */

const STATUS = { used: ["Used", "taskCheck"], unused: ["Unused", "inbox"], missing: ["Missing", "warning"] };
function Asset({ item }) {
  const name = useDocTitle(), [word, icon] = STATUS[item.status], more = item.users.length - USERS_SHOWN;
  const facts = [item.kind, item.status !== "missing" && sizeText(item.bytes), item.lastUsed && `last used ${dateOnly(item.lastUsed)}`].filter(Boolean);
  const users = item.users.slice(0, USERS_SHOWN).map((id) => `“${name(id)}”`).join(", ");
  return (
    <div className="option asset">
      <span className="asset-thumb">{item.kind.startsWith("Image") && item.status !== "missing" ? <img src={assetURL(item.name)} alt="" loading="lazy" /> : <Icon name={item.status === "missing" ? "help" : "doc"} size={16} />}</span>
      <div><b className="mono">{item.name}</b><p>{facts.join(" · ")}</p>{users && <p>In {users}{more > 0 && ` and ${more} more`}</p>}</div>
      <small className={cx("status", item.status)}><Icon name={icon} size={13} /> {word}</small>
    </div>
  );
}

export function Attachments() {
  const [all, setAll] = useState(null), [filter, setFilter] = useState("all"), readOnly = useStore((s) => s.readOnly);
  const load = () => attempt("Could not read the attachments", async () => { await saveFirst(); setAll(await api.assets()); });
  useEffect(() => { load(); }, []);
  const of = (status) => (all ?? []).filter((a) => status === "all" || a.status === status), unused = of("unused"), shown = of(filter);
  const move = async () => {
    if (!(await confirm({ title: `Move ${unused.length} unused files to backups/?`, text: "Nothing is deleted; Undo puts them back. To remove them for good, use Backups › Move to Trash.", action: "Move to Backups" }))) return;
    attempt("Could not move the files", () => changeVault(() => api.repairVault(unused.map((a) => `assetUnused:${a.name}`)), `Moved ${unused.length} unused files to backups/.`));
  };
  return (
    <>
      <div className="filter-row"><Segmented label="Show" value={filter} onChange={setFilter} options={[["all", "All"], ["used", "Used"], ["unused", "Unused"], ["missing", "Missing"]].map(([id, label]) => ({ id, label: `${label} ${of(id).length}` }))} /><Small onClick={load}>Check Again</Small></div>
      {unused.length > 0 && <Group><Option title={`${unused.length} unused files · ${total(unused)}`} text="No note, template or deleted note uses them."><Small disabled={!!readOnly} onClick={move}>Move Unused Files…</Small></Option></Group>}
      <Group title="Attachments" note="Last reference is the most recent edit of a note that uses the file.">{shown.length ? shown.slice(0, FILES_SHOWN).map((a) => <Asset key={a.name} item={a} />) : <p className="fact dim">{all ? "Nothing here." : "Checking…"}</p>}</Group>
    </>
  );
}

/* ---------- Backups ---------- */

const KIND_ICONS = { version: "history", migration: "upload", change: "restore", unusedFiles: "package", unreadableCopy: "warning", other: "doc" };
const STATES = { writing: " · interrupted", undone: " · undone", rolledBack: " · rolled back" };
const FILTERS = [{ id: "all", label: "All" }, { id: "version", label: "Versions" }, { id: "change", label: "Changes" }, { id: "migration", label: "Migrations" }, { id: "unusedFiles", label: "Unused files" }];
const restorable = (i) => ["version", "change", "unusedFiles", "migration"].includes(i.kind) && !["undone", "rolledBack"].includes(i.state);

async function restore(item, lines) {
  const isChange = item.kind === "change", why = item.kind === "version" ? "The current version of the note is saved first, so you can switch back." : "The files it replaces are copied to backups/ first; Undo puts them back.";
  if (!(await confirm({ title: isChange ? "Undo this change?" : "Restore this backup?", text: [...lines.slice(0, 5), why].join("\n"), action: isChange ? "Put Files Back" : "Restore" }))) return;
  if (item.kind === "version") await restoreVersion(item.docId, item.path.split("/").at(-1));
  else if (isChange) await undoChange(item.path.split("/")[1]);
  else await attempt("Could not restore", () => changeVault(() => api.restoreBackup(item.path), "Restored the backup. The version before it was backed up."));
}

function Backup({ item, open, onToggle, onTrash }) {
  const name = useDocTitle(), readOnly = useStore((s) => s.readOnly), known = useStore((s) => !!s.library.docs[item.docId]), [lines, setLines] = useState([]);
  useEffect(() => { if (open) attempt("Could not read the backup", () => api.previewBackup(item.path)).then((l) => setLines(l ?? [])); }, [open]);
  const canRestore = restorable(item) && (item.kind !== "version" || known);
  return (
    <div className="backup">
      <button type="button" className="option" aria-expanded={open} onClick={onToggle}><Icon name={KIND_ICONS[item.kind]} size={15} /><div><b>{item.docId ? `“${name(item.docId)}” · ${item.source}` : item.source}</b><p>{dateTime(item.at)} · {sizeText(item.bytes)}{STATES[item.state]}</p></div><Icon name={open ? "chevronDown" : "chevronRight"} size={14} /></button>
      {open && <div className="backup-body"><div className="excerpt">{lines.map((l, i) => <p key={i}>{translated(l)}</p>)}</div><div className="row-buttons">
        {canRestore && <Small disabled={!!readOnly && item.kind !== "change"} onClick={() => restore(item, lines)}>{item.kind !== "change" ? "Restore…" : item.state === "writing" ? "Roll Back…" : "Undo This Change…"}</Small>}
        <Small onClick={() => attempt("Could not open the folder", () => api.showBackup(item.path))}>Show in Files</Small>
        <Small danger disabled={item.state === "writing"} onClick={onTrash}>Move to Trash…</Small>
      </div></div>}
    </div>
  );
}

function Health({ health, old, onClean }) {
  const bad = health.unreadable.length;
  return (
    <Group title="Backup health" note="Draft keeps the newest 30 automatic versions of each note (one every 10 minutes while you edit) and 30 you save yourself; notes stay in Recently Deleted for 30 days.">
      <Option title={`${health.items} backups · ${sizeText(health.bytes)}`} text={`${health.notesWithVersions} notes have versions${health.oldest ? ` · oldest ${dateOnly(health.oldest)}` : ""}`}><small className={cx("status", bad ? "missing" : "used")}><Icon name={bad ? "warning" : "taskCheck"} size={13} /> {bad ? `${bad} can't be read` : "All readable"}</small></Option>
      <Option title="Clean up backups older than 30 days" text={old.length ? `${old.length} backups, ${total(old)}. The newest version of each note is always kept.` : "Nothing that old. The newest version of each note is always kept."}><Small disabled={!old.length} onClick={onClean}>Review…</Small></Option>
    </Group>
  );
}

export function Backups() {
  const [data, setData] = useState(null), [filter, setFilter] = useState("all"), [open, setOpen] = useState(null);
  const load = () => attempt("Could not read the backups", async () => { await saveFirst(); setData(await api.backups()); });
  useEffect(() => { load(); }, []);
  const trash = async (items) => {
    const names = items.slice(0, NAMED).map((i) => `• ${i.path}`), more = items.length > NAMED ? [`and ${items.length - NAMED} more`] : [];
    if (!(await confirm({ title: "Move to Trash?", text: [...names, ...more, "", "These backups leave Draft's vault and go to the system's trash. They are gone for good only when you empty it."].join("\n"), action: `Move ${items.length} to Trash`, danger: true }))) return;
    await attempt("Could not move the backups", async () => { const n = await api.trashBackups(items.map((i) => i.path)); toast(`Moved ${n} backups to the trash. You can put them back from there.`); });
    await load();
  };
  if (!data) return <p className="panel-note">Checking…</p>;
  const old = data.items.filter((i) => data.old.includes(i.path)), items = data.items.filter((i) => filter === "all" || i.kind === filter);
  return (
    <>
      <Health health={data.health} old={old} onClean={() => trash(old)} />
      <div className="filter-row"><Segmented label="Kind" value={filter} options={FILTERS} onChange={setFilter} /></div>
      <Group title="Backups">{items.length ? items.slice(0, BACKUPS_SHOWN).map((i) => <Backup key={i.path} item={i} open={open === i.path} onToggle={() => setOpen(open === i.path ? null : i.path)} onTrash={() => trash([i])} />) : <p className="fact dim">No backups of this kind yet.</p>}</Group>
    </>
  );
}

/* ---------- Migration ---------- */

function MigrationResult({ m }) {
  const schemas = Object.entries(m.docSchemas).map(([k, n]) => `${k} × ${n}`).join(", ");
  return (
    <>
      <Fact icon={m.ok ? "taskCheck" : "warning"} tone={m.ok ? "good" : "bad"}>{m.ok ? `The copy migrated and read back with nothing lost (${m.documents} notes).` : `${m.problems.length} problems: ${m.problems.slice(0, 3).map(translated).join("; ")}`}</Fact>
      <Fact icon="info">Found: library schema {m.librarySchema ?? "?"}; notes {schemas}</Fact>
      <Fact icon={m.needsMigration ? "upload" : "taskCheck"}>{m.needsMigration ? `Expected changes: ${m.expectedChanges.join("; ")}` : "Already in the current format; nothing would change."}</Fact>
      <Fact icon="info">{m.unknownFields.length ? `Kept as they are (unknown to this Draft): ${m.unknownFields.slice(0, NAMED).join(", ")}` : "No fields this Draft doesn't know."}</Fact>
    </>
  );
}

export function Migration() {
  const [result, setResult] = useState(null), [plan, setPlan] = useState(null), [busy, setBusy] = useState(false), [copies, setCopies] = useState([]);
  const run = async (what, work) => { setBusy(true); await attempt(what, work); setBusy(false); };
  useEffect(() => { attempt("Could not read the backups", async () => setCopies((await api.backups()).items.filter((i) => i.kind === "migration"))); }, []);
  const validate = () => run("Could not check", async () => { await saveFirst(); setResult(await api.validateMigration()); });
  const roll = () => run("Could not roll back", () => changeVault(api.rollBack, `Put back ${plan.files.length} files from before the migration. Quit Draft and open the older version to keep using them.`));
  return (
    <>
      <Group title="Migration check" note="Draft updates a copy of the vault in memory to this version's format, reads it back and compares every note, title, block id and link. The real vault is never touched.">
        <Option title="Validate Migration" text={`This Draft writes library schema ${LIBRARY_SCHEMA} and note schema ${DOC_SCHEMA}.`}><Small disabled={busy} onClick={validate}>Validate</Small></Option>
        {result && <MigrationResult m={result} />}
      </Group>
      <Group title="Roll back" note="Draft copies every file before it updates its format. Rolling back puts those copies back (after backing up the current files) and opens the vault read-only so it isn't updated again.">
        <Option title={copies.length ? `${copies.length} copies from earlier migrations` : "No migration copies"} text={copies[0] && `Newest: ${copies[0].path.split("/").at(-1)}`}><Small disabled={!copies.length || busy} onClick={() => run("Could not plan", async () => setPlan(await api.previewRollback()))}>Review…</Small></Option>
      </Group>
      {plan && <Plan title="Roll back" plan={plan} busy={busy} action="Roll Back" onRun={roll} onCancel={() => setPlan(null)} />}
    </>
  );
}
