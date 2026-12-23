// Info and Share panels.
import { useEffect, useState } from "preact/hooks";
import { docStats } from "../../core/blocks.js";
import { relativeTime } from "../../core/days.js";
import { folderPath } from "../../core/library.js";
import { setState, useStore } from "../store.js";
import { openMenu } from "../actions/feedback.js";
import * as A from "../actions/library.js";
import { copyMarkdown, exportHtml, exportMarkdown, exportSite, printDoc } from "../actions/export.js";
import { present } from "../sheets.jsx";
import { commandById, keyLabel } from "../../editor/commands.js";
import { redo, undo } from "prosemirror-history";
import { moveItems } from "../menus.js";
import { Icon } from "../icons.jsx";
import { cx, Segmented, Switch } from "../widgets.jsx";
import { PanelHead } from "./format.jsx";

const Action = ({ icon, label, onClick, danger, hint, disabled }) => <button type="button" disabled={disabled} className={cx("action", danger && "danger")} onClick={onClick}><Icon name={icon} size={15} /><span>{label}</span>{hint && <kbd>{hint}</kbd>}</button>;
const Fact = ({ icon, label, value }) => <div className="fact"><Icon name={icon} size={14} /><span>{label}</span><b>{value}</b></div>;

function PageInfo({ id, doc }) {
  const lib = useStore((s) => s.library), meta = lib.docs[id], saved = useStore((s) => s.save[id]);
  const [versions, setVersions] = useState(null);
  useEffect(() => { let live = true; window.draft.snapshots(id).then((v) => { if (live) setVersions(v.length); }, () => {}); return () => { live = false; }; }, [id, saved]);
  const { words, blocks, chars } = docStats(doc.content);
  return (
    <>
      <h5>Properties</h5>
      <Fact icon="calendar" label="Created" value={relativeTime(doc.createdAt)} /><Fact icon="clock" label="Updated" value={relativeTime(doc.updatedAt)} /><Fact icon="type" label="Words" value={words.toLocaleString()} /><Fact icon="text" label="Characters" value={chars.toLocaleString()} />
      <Fact icon="layers" label="Blocks" value={blocks} /><Fact icon="folder" label="Location" value={folderPath(lib, meta.folderId).map((f) => f.name).join(" / ") || "Unsorted"} />
      <h5>Actions</h5>
      <Action icon="present" label="Present" hint="Ctrl Alt P" onClick={() => present(id)} />
      <Action icon="cursor" label="Focus Mode" hint="Ctrl ⇧ F" onClick={() => setState({ focusMode: true, panel: null })} />
      <Action icon="move" label="Move to…" onClick={(e) => openMenu(e.currentTarget, moveItems(id))} />
      <Action icon={meta.starred ? "unstar" : "star"} label={meta.starred ? "Remove Star" : "Star Document"} onClick={() => A.toggleStar(id)} />
      <Action icon="copy" label="Duplicate" onClick={() => A.duplicateDoc(id)} />
      <Action icon="template" label="Save as Template…" onClick={() => A.saveAsTemplate(id)} />
      <Action icon="markdown" label="Export as Markdown…" onClick={() => exportMarkdown([id], doc.title)} />
      <Action icon="history" label={`Version History${versions ? ` (${versions})` : ""}`} hint="Ctrl Alt Y" onClick={() => setState({ overlay: { kind: "history", docId: id } })} />
      <Action icon="download" label="Save a Version Now" hint="Ctrl Alt S" onClick={() => A.saveVersion(id)} />
      <Action icon="trash" label="Move to Recently Deleted" danger onClick={() => A.trashDoc(id)} />
    </>
  );
}

function Actions({ editor, id }) {
  const run = (cmd) => () => commandById(cmd).run(editor);
  const cmd = (cid) => { const c = commandById(cid); return <Action key={cid} icon={c.icon} label={c.title} hint={keyLabel(c.key)} onClick={run(cid)} />; };
  return (
    <div onMouseDown={(e) => e.preventDefault()}>
      <h5>Document</h5>
      <Action icon="findDoc" label="Find and Replace" hint="Ctrl F" onClick={() => setState({ railPane: "find" })} /><Action icon="search" label="Quick Open" hint="Ctrl O" onClick={() => setState({ overlay: { kind: "quickOpen" } })} />
      <Action icon="undo" label="Undo" hint="Ctrl Z" onClick={() => editor.exec(undo)} /><Action icon="redo" label="Redo" hint="Ctrl ⇧ Z" onClick={() => editor.exec(redo)} />
      <h5>Blocks</h5>{["block.group", "block.ungroup", "block.duplicate", "block.copyLink", "block.moveUp", "block.moveDown"].map(cmd)}
      <Action icon="markdown" label="Copy as Markdown" onClick={() => copyMarkdown(id)} /><Action icon="print" label="Print…" hint="Ctrl P" onClick={() => printDoc(id)} />
    </div>
  );
}

export function InfoPanel({ id, doc, editor, close }) {
  const [tab, setTab] = useState("info");
  return <><PanelHead title="Info" close={close} /><Segmented label="Info" value={tab} options={[{ id: "info", label: "Page Info" }, { id: "actions", label: "Actions" }]} onChange={setTab} />{tab === "info" ? <PageInfo id={id} doc={doc} /> : editor && <Actions editor={editor} id={id} />}</>;
}

export function SharePanel({ id, doc, close }) {
  const [styled, setStyled] = useState(true);
  return (
    <>
      <PanelHead title="Export" close={close} />
      <Action icon="markdown" label="Markdown + assets folder…" onClick={() => exportMarkdown([id], doc.title)} /><Action icon="copy" label="Copy as Markdown" onClick={() => copyMarkdown(id)} />
      <Action icon="print" label="Print…" onClick={() => printDoc(id, styled)} /><Action icon="copy" label="Duplicate" onClick={() => A.duplicateDoc(id)} />
      <label className="inline"><span>Use document style</span><Switch label="Use document style" on={styled} onChange={setStyled} /></label>
      <Action icon="doc" label="PDF…" onClick={() => exportHtml(id, "pdf", styled)} /><Action icon="globe" label="Web page (HTML)…" onClick={() => exportHtml(id, "html", styled)} />
      <Action icon="image" label="Picture (PNG)…" onClick={() => exportHtml(id, "png", styled)} /><Action icon="globe" label="Website folder…" onClick={() => exportSite([id], doc.title || "Untitled")} />
      <p className="panel-note">Markdown exports include a lossless draft-export.json next to the text.</p>
    </>
  );
}
