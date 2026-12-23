// The sidebar beside an open document: outline, backlinks, tasks, attachments and find.
import { useEffect, useRef, useState } from "preact/hooks";
import { attachmentsOf, outlineOf, tasksOf } from "../core/blocks.js";
import { relativeTime } from "../core/days.js";
import { liveDocs, titleOf } from "../core/library.js";
import { backlinks } from "../core/vaultindex.js";
import { setState, useStore } from "./store.js";

import { activeEditor, changeDoc } from "./actions/save.js";
import { openDoc, openDocFrom } from "./actions/tabs.js";
import { setTaskChecked } from "../core/blocks.js";
import { openTarget } from "./editorhost.js";
import { Icon } from "./icons.jsx";
import { Checkbox, IconButton, MiniPage, Segmented } from "./widgets.jsx";
import { RailTop, Row } from "./rail.jsx";

const PANES = [{ id: "toc", icon: "toc", title: "Table of Contents" }, { id: "backlinks", icon: "backlink", title: "Backlinks" }, { id: "tasks", icon: "taskCheck", title: "Tasks" }, { id: "attachments", icon: "paperclip", title: "Attachments" }, { id: "find", icon: "findDoc", title: "Find in Document" }];
const SAVE_TEXT = { saving: "Saving…", error: "Not saved" };
const jump = (docId, blockId) => blockId && setState({ focusBlock: { docId, blockId, at: Date.now() } });
const Empty = ({ children }) => <p className="rail-empty">{children}</p>;

function Contents({ doc }) {
  const items = outlineOf(doc.content);
  const top = Math.min(9, ...items.filter((i) => i.kind === "heading").map((i) => i.level));
  if (!items.length) return <Empty>Headings and nested pages appear here</Empty>;
  return items.map((i) => <Row key={i.id} icon={i.kind === "page" ? "doc" : "hash"} label={i.text} depth={i.kind === "page" ? 0 : i.level - top} onOpen={(e) => (i.kind === "page" && i.docId ? openDocFrom(e, i.docId) : jump(doc.id, i.id))} />);
}
function Backlinks({ id }) {
  const index = useStore((s) => s.index), lib = useStore((s) => s.library);
  const hits = backlinks(index, id, new Set(liveDocs(lib).map((m) => m.id)));
  if (!hits.length) return <Empty>Type [[ in another document to link here</Empty>;
  return hits.map(({ source, link }, i) => <button key={`${source}${link.block}${i}`} type="button" className="rail-card" onClick={() => openDoc(source, link.block)}><b>{titleOf(lib.docs[source])}</b><span>{link.text}</span></button>);
}
function Tasks({ doc }) {
  const tasks = tasksOf(doc.content);
  if (!tasks.length) return <Empty>Type [] and a space to start a checklist</Empty>;
  const set = (id, checked) => {
    const entry = activeEditor();
    if (entry?.id === doc.id) entry.editor.setTaskChecked(id, checked);
    else changeDoc(doc.id, { content: setTaskChecked(doc.content, id, checked) ?? doc.content });
  };
  return <><p className="rail-note">{tasks.filter((t) => t.checked).length} of {tasks.length} done</p>{tasks.map((t) => <div key={t.id} className="rail-task"><Checkbox checked={t.checked} label={t.text || "Empty task"} onChange={(c) => set(t.id, c)} /><button type="button" className={t.checked ? "done" : ""} onClick={() => jump(doc.id, t.id)}>{t.text || "Empty task"}</button></div>)}</>;
}
function Attachments({ doc }) {
  const items = attachmentsOf(doc.content);
  if (!items.length) return <Empty>Images, files and links appear here</Empty>;
  const icon = { image: "image", file: "paperclip", link: "link" };
  const open = (a) => (a.kind === "link" ? openTarget(a.ref) : jump(doc.id, a.blockId));
  return items.map((a, i) => <Row key={`${a.ref}${i}`} icon={icon[a.kind]} label={a.label} onOpen={() => open(a)} />);
}

function Find({ id }) {
  useStore((s) => s.editorTick);
  const [term, setTerm] = useState(""), [replacement, setReplacement] = useState("");
  const input = useRef(null);
  const editor = activeEditor()?.id === id ? activeEditor().editor : null;
  useEffect(() => { input.current?.focus(); input.current?.select(); return () => { const e = activeEditor()?.editor; if (e && !e.view.isDestroyed) e.find(""); }; }, []);
  const show = (result) => { if (result?.match) editor.view.domAtPos(result.match.from).node.parentElement?.scrollIntoView({ block: "center" }); };
  const search = (t) => { setTerm(t); show(editor?.find(t)); };
  const state = editor?.findState() ?? { count: 0, current: 0 };
  const step = (n) => show(editor?.find(term, state.current + n));
  return (
    <div className="find">
      <div className="field"><Icon name="search" size={14} /><input ref={input} value={term} placeholder="Find" aria-label="Find" onInput={(e) => search(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); } if (e.key === "Escape") { setState({ railPane: "toc" }); editor?.view.focus(); } }} /></div>
      <div className="find-row"><span>{term ? (state.count ? `${state.current + 1} of ${state.count}` : "No matches") : ""}</span><IconButton icon="chevronUp" label="Previous match" disabled={!state.count} onClick={() => step(-1)} /><IconButton icon="chevronDown" label="Next match" disabled={!state.count} onClick={() => step(1)} /></div>
      <div className="field"><Icon name="replace" size={14} /><input value={replacement} placeholder="Replace with" aria-label="Replace with" onInput={(e) => setReplacement(e.currentTarget.value)} /></div>
      <div className="find-row"><button type="button" className="button small" disabled={!state.count} onClick={() => { editor.replaceMatch(replacement); show(editor.findState()); }}>Replace</button><button type="button" className="button small" disabled={!state.count} onClick={() => editor.replaceMatch(replacement, true)}>Replace All</button></div>
    </div>
  );
}

export function DocRail({ id, onBrowse }) {
  const doc = useStore((s) => s.docs[id]), meta = useStore((s) => s.library.docs[id]), save = useStore((s) => s.save[id]), pane = useStore((s) => s.railPane);
  const Pane = { toc: Contents, backlinks: Backlinks, tasks: Tasks, attachments: Attachments, find: Find }[pane];
  return (
    <>
      <RailTop><IconButton icon="allDocs" label="Show the library sidebar" onClick={onBrowse} /></RailTop>
      <div className="doc-head"><MiniPage meta={meta} /><div><b>{titleOf(meta)}</b><span className={save === "error" ? "bad" : ""}>Edited {relativeTime(meta.updatedAt)} · {SAVE_TEXT[save] ?? "Saved"}</span></div></div>
      <Segmented label="Sidebar" value={pane} options={PANES} onChange={(p) => setState({ railPane: p })} />
      <h4 className="rail-title">{PANES.find((p) => p.id === pane).title}</h4>
      <div className="rail-scroll">{doc && <Pane key={pane} doc={doc} id={id} />}</div>
    </>
  );
}
