// Report a Problem (SupportViews.swift): a file the user reads before saving it; nothing is sent.
import { useEffect, useState } from "preact/hooks";
import { setState } from "./store.js";
import { attempt, toast } from "./actions/feedback.js";
import { reportFacts, saveReport } from "./actions/support.js";
import { Modal } from "./modal.jsx";

const close = () => setState({ overlay: null });
const Check = ({ on, set, children }) => <label className="check-label"><input type="checkbox" checked={on} onChange={(e) => set(e.currentTarget.checked)} /> {children}</label>;

export function ReportSheet() {
  const [description, setDescription] = useState(""), [includeLog, setLog] = useState(true), [screenshot, setScreenshot] = useState(false), [text, setText] = useState(""), [files, setFiles] = useState(0);
  useEffect(() => { attempt("Could not count the attachments", window.draft.assets).then((a) => setFiles(a?.filter((x) => x.status !== "missing").length ?? 0)); }, []);
  useEffect(() => {
    let live = true;
    attempt("Could not prepare the report", () => window.draft.reportText({ description, includeLog, ...reportFacts(files) })).then((t) => { if (live && t) setText(t); });
    return () => { live = false; };
  }, [description, includeLog, files]);
  return (
    <Modal close={close} className="report" label="Report a Problem">
      <h3>Report a Problem</h3>
      <p>Describe what happened. Draft writes a report file you can read below and save; nothing is sent. Note text, titles, file names and the vault's location are never included.</p>
      <textarea data-first rows={4} value={description} aria-label="What happened" onInput={(e) => setDescription(e.currentTarget.value)} />
      <Check on={includeLog} set={setLog}>Include the recent log (events and ids only)</Check>
      <Check on={screenshot} set={setScreenshot}>Include a screenshot of the Draft window (it may show note text)</Check>
      <h5>Exactly what will be saved</h5>
      <pre tabIndex={0}>{text}</pre>
      <div className="buttons"><button type="button" className="button" onClick={() => attempt("Could not copy", async () => { await window.draft.copy(text); toast("Report copied."); })}>Copy</button><span className="spacer" /><button type="button" className="button" onClick={close}>Cancel</button><button type="button" className="button primary" disabled={!text} onClick={() => saveReport(text, screenshot)}>Save Report…</button></div>
    </Modal>
  );
}
