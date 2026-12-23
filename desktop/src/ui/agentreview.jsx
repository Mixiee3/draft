// The review of an agent's proposal: who wants what, and how each note would look afterwards.
import { useEffect, useMemo, useState } from "preact/hooks";
import { allEdits, changesLibrary, fullPath, isDestructive, isPhrase } from "../core/agents/edits.js";
import { findBlock, nodeText } from "../core/blocks.js";
import { diffLines, linesOf } from "../core/diff.js";
import { sameJSON } from "../core/json.js";
import { descendants, titleOf } from "../core/library.js";
import { resolveStyle } from "../core/styles.js";
import { accept, decideLater, partsOf, previewOf, reject } from "./actions/agents.js";
import { Modal } from "./modal.jsx";
import { getState } from "./store.js";
import { cx, StyleThumb } from "./widgets.jsx";
import { reasonOf } from "./i18n.js";

const AROUND = 2, SHORT = 70;
const brief = (s) => (s.length > SHORT ? `${s.slice(0, SHORT)}…` : s);
const words = (action) => { const s = action.replaceAll("_", " "); return s[0].toUpperCase() + s.slice(1); };

/** One line for an edit whose effect the changed text does not show. */
function describe(e, doc) {
  const block = doc && findBlock(doc.content, e.blockId), where = block ? ` in “${brief(nodeText(block)) || block.type}”` : "";
  if (isPhrase(e.action)) return `${words(e.action)}${e.value ? ` ${e.value}` : ""}: “${brief(e.text)}”`;
  if (["append", "insert_blocks", "replace_text", "replace_document"].includes(e.action)) return words(e.action) + (e.action === "replace_text" ? where : "");
  if (["insert_image", "insert_file"].includes(e.action)) return `${words(e.action)}: copies ${e.value} into your notes`;
  return `${words(e.action)}${e.text ? ` “${brief(e.text)}”` : ""}${e.value ? ` ${brief(e.value)}` : ""}${where}`;
}
function describeLibrary(p, e) {
  const lib = getState().library, home = (m) => m?.spaceId ?? lib.spaces[0].id, place = (folder, space) => fullPath(lib, folder && folder !== "unsorted" ? folder : null, space) + (folder && folder !== "unsorted" ? "" : " › Unsorted");
  const meta = lib.docs[p.documentId];
  switch (e.action) {
    case "create_document": return [`New note “${e.expectedText}” in ${place(e.value, e.target ?? lib.space.id)}`];
    case "rename_document": return [`Rename “${titleOf(meta)}” to “${e.expectedText}”`];
    case "move_document": return [`Move “${titleOf(meta)}” to ${place(e.value, e.target ?? home(meta))}`, ...(meta && descendants(lib, meta.id).length ? [`${descendants(lib, meta.id).length} nested pages move with it`] : [])];
    case "delete_document": return meta ? [meta, ...descendants(lib, meta.id).map((id) => lib.docs[id])].map((m) => `Move “${titleOf(m)}” to Recently Deleted`) : ["The note is not available any more"];
    case "create_folder": return [`New folder ${fullPath(lib, e.value, e.target)} › ${e.expectedText}`];
    case "rename_folder": { const f = lib.folders.find((x) => x.id === e.blockId); return [f ? `Rename the folder ${fullPath(lib, f.id, home(f))} to “${e.expectedText}”` : "The folder no longer exists"]; }
    default: return [`New style “${e.expectedText}”${meta ? `, used for “${titleOf(meta)}”` : ""}`];
  }
}

/** Only the changed lines and a few around them. */
function Changes({ before, after }) {
  const lines = useMemo(() => diffLines(linesOf(before), linesOf(after)), [before, after]);
  const near = (i) => lines.slice(Math.max(0, i - AROUND), i + AROUND + 1).some((l) => l.kind !== "same");
  if (lines.every((l) => l.kind === "same")) return null;
  const rows = lines.map((l, i) => ({ ...l, shown: near(i) })).filter((l, i, all) => l.shown || i === 0 || all[i - 1].shown);
  return <div className="change">{rows.map((l, i) => (l.shown ? <p key={i} className={cx(l.kind)}>{l.text || "\u00a0"}</p> : <p key={i} className="gap">…</p>))}</div>;
}
function Looks({ before, after }) {
  if (sameJSON(before.appearance, after.appearance)) return null;
  const { userStyles } = getState().library, look = (d) => resolveStyle(d.appearance, userStyles);
  return <div className="looks"><div><StyleThumb tokens={look(before)} name="Now" />Now</div><div><StyleThumb tokens={look(after)} name="After" />After</div></div>;
}
const Note = ({ part, change, title }) => <section>{title && <h5>{part.documentTitle || "Untitled"}</h5>}<ul>{part.edits.map((e, i) => <li key={i}>{describe(e, change?.doc)}</li>)}</ul>{change && <><Changes before={change.doc} after={change.after} /><Looks before={change.doc} after={change.after} /></>}</section>;

export function AgentReview({ proposal: p }) {
  const [changes, setChanges] = useState(null), [problem, setProblem] = useState(null), [created] = p.edits ?? [];
  useEffect(() => { previewOf(p).then(setChanges, (e) => setProblem(reasonOf(e))); }, [p.id]);
  const parts = Array.isArray(p.parts) || Array.isArray(p.edits) ? partsOf(p) : [], onLibrary = !problem && changesLibrary(p);
  return (
    <Modal close={() => decideLater(p)} className="agent" label="Proposed change">
      <div className="panel-head"><h3>{p.client ?? "An agent"} proposes a change</h3></div>
      <p>{p.instruction} <small>{p.parts ? `· ${p.parts.length} notes` : !onLibrary && p.documentTitle ? `· “${p.documentTitle}”` : ""}</small></p>
      <div className="modal-scroll">
        {problem && <p className="warn">This cannot be applied: {problem}</p>}
        {!problem && isDestructive(p) && <p className="warn">This removes or moves something you have.</p>}
        {onLibrary && <ul>{describeLibrary(p, created).map((t) => <li key={t}>{t}</li>)}</ul>}
        {onLibrary && created.text && <div className="change">{created.text.split("\n").map((t, i) => <p key={i} className="add">{t || "\u00a0"}</p>)}</div>}
        {!onLibrary && !problem && parts.map((part, i) => <Note key={part.documentId} part={part} change={changes?.[i]} title={parts.length > 1} />)}
      </div>
      <p className="panel-note">{allEdits(p).length > 1 ? "All of it is applied, or nothing. " : ""}Undo takes it back in one step.</p>
      <div className="buttons"><button type="button" className="button" onClick={() => reject(p)}>Reject</button><button type="button" className="button" onClick={() => decideLater(p)}>Later</button><button type="button" className="button primary" disabled={!!problem || !changes} onClick={() => accept(p)}>Apply</button></div>
    </Modal>
  );
}
