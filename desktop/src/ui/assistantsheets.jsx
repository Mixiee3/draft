// The Assistant's two checks: what OpenAI would receive, and what would change in the note.
import { useMemo } from "preact/hooks";
import { changedShare, diffWords, SCOPES } from "../core/assistant.js";
import { place, sendToOpenAI } from "./actions/assistant.js";
import { setState, useSettings } from "./store.js";
import { Answer } from "./assistant.jsx";
import { Modal } from "./modal.jsx";

const MANY_CHANGES = 0.4;
const close = () => setState({ overlay: null });

export function AssistantConsent({ ask }) {
  const { openAIModel } = useSettings();
  return (
    <Modal close={close} className="agent" label="Review what OpenAI will receive">
      <div className="panel-head"><h3>Review what OpenAI will receive</h3></div>
      <p>Text: {SCOPES[ask.request.scope]} · Model: {openAIModel}</p>
      <div className="modal-scroll"><pre className="sent">{ask.prepared.turns.map((t) => `${t.role[0].toUpperCase()}${t.role.slice(1)}:\n${t.text}`).join("\n\n")}</pre></div>
      <p className="panel-note">Only the text shown here is sent, with your API key for authentication. Draft does not send your other notes.</p>
      <div className="buttons"><button type="button" className="button" onClick={close}>Cancel</button><button type="button" className="button primary" data-first onClick={() => sendToOpenAI(ask)}>Send to OpenAI</button></div>
    </Modal>
  );
}

export function AssistantPreview({ preview: p }) {
  const parts = useMemo(() => (p.replace ? diffWords(p.original, p.text) : []), [p]), apart = !p.replace || changedShare(parts) > MANY_CHANGES;
  return (
    <Modal close={close} className="agent" label="Review the change">
      <div className="panel-head"><h3>{p.replace ? "Review the change" : "Review the text to insert"}</h3></div>
      <div className="modal-scroll">
        {!apart && <><h5>Changes</h5><p className="legend"><ins>Added</ins><del>Removed</del></p><p className="words">{parts.map((x, i) => (x.kind === "same" ? x.text : x.kind === "add" ? <ins key={i}>{x.text}</ins> : <del key={i}>{x.text}</del>))}</p></>}
        {apart && p.replace && <><h5>Before</h5><Answer text={p.original} /></>}
        {apart && <><h5>{p.replace ? "After" : "New text"}</h5><Answer text={p.text} /></>}
      </div>
      {!p.replace && <p className="panel-note">{p.why}</p>}
      <p className="panel-note">You can undo the change with Ctrl+Z.</p>
      <div className="buttons"><button type="button" className="button" onClick={close}>Cancel</button><button type="button" className={p.replace ? "button" : "button primary"} data-first={!p.replace || undefined} onClick={() => place(p, false)}>Insert Below</button>{p.replace && <button type="button" className="button primary" data-first onClick={() => place(p, true)}>Replace</button>}</div>
    </Modal>
  );
}
