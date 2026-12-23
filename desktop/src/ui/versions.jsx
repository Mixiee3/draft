// Version History: the versions of one note and what restoring the chosen one would change (VersionHistoryView.swift).
import { useEffect, useMemo, useState } from "preact/hooks";
import { relativeTime } from "../core/days.js";
import { assetNames } from "../core/importing.js";
import { titleOf } from "../core/library.js";
import { brokenLinks, lostLinkTargets, summaryOf, versionDiff } from "../core/versiondiff.js";
import { diffWords } from "../core/assistant.js";
import { attempt } from "./actions/feedback.js";
import { restoreVersion, saveVersion } from "./actions/library.js";
import { flushDocs } from "./actions/save.js";
import { Icon } from "./icons.jsx";
import { plural } from "./i18n.js";
import { Modal } from "./modal.jsx";
import { setState, useStore } from "./store.js";
import { cx } from "./widgets.jsx";

const SOURCES = { manual: ["Saved by you", "star"], "before-restore": ["Before a restore", "undo"], auto: ["Automatic", "history"] }, SHOWN = 300;
const KINDS = { added: ["circlePlus", "comes back"], removed: ["minus", "not in this version"], edited: ["pencil", "text differs"], formatted: ["bold", "formatting differs"], moved: ["updown", "in another place"] };
const close = () => setState({ overlay: null });
const sourceOf = (v) => SOURCES[v.source] ?? SOURCES.auto;
const when = (at) => new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const TAGS = { add: "ins", del: "del" };

function Change({ icon, label, words, notes = [] }) {
  return <div className="change"><small><Icon name={icon} size={12} /> {label}</small><p>{words.map((w, i) => { const Tag = TAGS[w.kind]; return Tag ? <Tag key={i}>{w.text}</Tag> : w.text; })}</p>{notes.length > 0 && <small>{notes.join(" · ")}</small>}</div>;
}
const plainWords = (text) => [{ kind: "same", text }];
function Diff({ diff }) {
  return (
    <>
      {diff.title && <Change icon="type" label="Title" words={diffWords(...diff.title)} />}
      {diff.look.map((x) => <Change key={x} icon="palette" label="Look" words={plainWords(x)} />)}
      {diff.assetsAdded.map((x) => <Change key={x} icon="paperclip" label="Attachment comes back" words={plainWords(x)} />)}
      {diff.assetsRemoved.map((x) => <Change key={x} icon="paperclip" label="Attachment not in this version" words={plainWords(x)} />)}
      {diff.blocks.slice(0, SHOWN).map((b) => <Change key={b.id} icon={KINDS[b.kind][0]} label={`${b.type} · ${KINDS[b.kind][1]}`} words={b.words} notes={b.notes} />)}
      {diff.blocks.length > SHOWN && <p className="panel-note">and {diff.blocks.length - SHOWN} more changes</p>}
    </>
  );
}

/** What a restore would affect beyond the text. */
function Warnings({ check: { linked, recoverable, missing, broken } }) {
  const line = (icon, tone, text) => <p className={cx("fact", tone)}><Icon name={icon} size={14} /><span>{text}</span></p>;
  return (
    <div className="sheet restore-check">
      {line("lock", "good", "Block ids are kept as they were in this version, so links into unchanged blocks keep working.")}
      {linked > 0 && line("link", "warn", plural(linked, "1 block that other notes link to doesn't exist in this version. Those links are kept and work again if you undo.", `${linked} blocks that other notes link to don't exist in this version. Those links are kept and work again if you undo.`))}
      {recoverable > 0 && line("restore", "", plural(recoverable, "1 attachment was moved out as unused; Draft puts it back.", `${recoverable} attachments were moved out as unused; Draft puts them back.`))}
      {missing > 0 && line("warning", "warn", plural(missing, "1 attachment this version uses is no longer on this computer and will show as missing.", `${missing} attachments this version uses are no longer on this computer and will show as missing.`))}
      {broken > 0 && line("link", "warn", plural(broken, "1 link points to a note that no longer exists.", `${broken} links point to notes that no longer exist.`))}
    </div>
  );
}

/** The chosen version, compared with the note as it is now. */
function useCheck(docId, name) {
  const doc = useStore((s) => s.docs[docId]), docs = useStore((s) => s.library.docs), userStyles = useStore((s) => s.library.userStyles), index = useStore((s) => s.index), [old, setOld] = useState(null);
  useEffect(() => {
    let live = true;
    setOld(null);
    if (name) attempt("Could not read the version", async () => { const version = await window.draft.loadSnapshot(docId, name); return { version, assets: await window.draft.checkAssets(assetNames([version])) }; }).then((r) => { if (live) setOld(r); });
    return () => { live = false; };
  }, [docId, name]);
  return useMemo(() => old && doc && { diff: versionDiff(doc, old.version, { userStyles }), linked: lostLinkTargets(doc, old.version, index).length, broken: brokenLinks(old.version, docs), ...old.assets }, [old, doc]);
}

function Detail({ docId, name }) {
  const check = useCheck(docId, name), readOnly = useStore((s) => s.readOnly), [sure, setSure] = useState(false);
  useEffect(() => setSure(false), [name]);
  if (!name) return <p className="panel-note">Choose a version.</p>;
  if (!check) return null;
  return (
    <div className="version">
      <div className="version-diff"><b>{check.diff.empty ? "This version is the same as the note now." : `Restoring this version changes: ${summaryOf(check.diff)}`}</b>{sure && <Warnings check={check} />}<Diff diff={check.diff} /></div>
      <div className="buttons"><p className="panel-note">{sure ? "The note as it is now is saved as a version first. Ctrl+Z undoes the restore." : "Struck-through text is in the note now; underlined text comes back with this version."}</p>
        {sure ? <><button key="cancel" type="button" className="button" onClick={() => setSure(false)}>Cancel</button><button key="restore" type="button" className="button primary" onClick={() => restoreVersion(docId, name)}>Restore This Version</button></>
          : <button key="ask" type="button" className="button primary" disabled={check.diff.empty || !!readOnly} onClick={() => setSure(true)}>Restore…</button>}</div>
    </div>
  );
}

export function Versions({ docId }) {
  const saved = useStore((s) => s.save[docId]), meta = useStore((s) => s.library.docs[docId]), readOnly = useStore((s) => s.readOnly), [list, setList] = useState(null), [picked, setPicked] = useState(null), [tick, setTick] = useState(0);
  useEffect(() => { flushDocs(); }, []);
  useEffect(() => { attempt("Could not read the versions", () => window.draft.snapshots(docId)).then((l) => { setList(l ?? []); setPicked((p) => p ?? l?.[0]?.name ?? null); }); }, [docId, tick, saved]);
  const move = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key], at = list.findIndex((v) => v.name === picked) + step;
    if (!step || !list[at]) return;
    e.preventDefault(); setPicked(list[at].name); e.currentTarget.children[at].focus();
  };
  return (
    <Modal close={close} className="versions" label="Version History">
      <div className="panel-head"><div><h3>Version History</h3><small>“{titleOf(meta)}” · {list?.length ?? 0} version{list?.length === 1 ? "" : "s"} on this computer</small></div><button type="button" className="button small" disabled={!!readOnly} onClick={async () => { await saveVersion(docId); setTick(tick + 1); }}>Save Version Now</button><button type="button" className="button small" onClick={close}>Done</button></div>
      {list?.length === 0 ? <div className="empty-state"><Icon name="history" size={28} /><h2>No versions yet</h2><p>Draft saves a version every 10 minutes while you edit. Use Save Version Now to keep this one.</p></div> : (
        <div className="versions-body">
          <div className="versions-list" onKeyDown={move}>{list?.map((v) => <button key={v.name} type="button" className={cx(picked === v.name && "on")} aria-pressed={picked === v.name} onClick={() => setPicked(v.name)}><b>{when(v.savedAt)}</b><small><Icon name={sourceOf(v)[1]} size={11} /> {sourceOf(v)[0]} · {relativeTime(v.savedAt)}</small></button>)}</div>
          <Detail docId={docId} name={picked} />
        </div>
      )}
    </Modal>
  );
}
