// The Assistant beside the page: the conversation, the text it may read, and the question field.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ACTIONS, SCOPES } from "../core/assistant.js";
import * as A from "./actions/assistant.js";
import { attempt, openMenu, toast } from "./actions/feedback.js";
import { setSettings } from "./actions/save.js";
import { readAloud } from "./actions/speech.js";
import { openDoc } from "./actions/tabs.js";
import { getState, setState, useSettings, useStore } from "./store.js";
import { Icon } from "./icons.jsx";
import { cx, IconButton, Segmented } from "./widgets.jsx";

const set = (patch) => setState((s) => ({ assistant: { ...s.assistant, ...patch } }));
const CHIPS = ["summarize", "explain", "rewrite", "shorten", "expand", "outline"], NEAR_END = 60;
export const sizeOf = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`);

/* ---------- Answers ---------- */

const INLINE = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*\s][^*]*\*|\[[^\]]+\]\([^)]+\))/;
function inline(text) {
  return text.split(INLINE).map((t, i) => {
    if (i % 2 === 0) return t;
    if (t.startsWith("`")) return <code key={i}>{t.slice(1, -1)}</code>;
    if (t.startsWith("**") || t.startsWith("__")) return <b key={i}>{t.slice(2, -2)}</b>;
    return t.startsWith("[") ? t.slice(1, t.indexOf("](")) : <i key={i}>{t.slice(1, -1)}</i>;
  });
}
/** Bold, italics, code and headings line by line; everything else stays readable as it is. */
export const Answer = ({ text }) => <div className="answer">{text.split("\n").map((line, i) => { const head = /^\s*#{1,6}\s+(.*)$/.exec(line); return <p key={i} className={cx(head && "head")}>{inline(head ? head[1] : line)}</p>; })}</div>;

function Sources({ sources }) {
  return <div className="sources"><h5>Sources</h5>{sources.map((s) => <button key={s.n} type="button" onClick={() => openDoc(s.docId, s.blockId ?? null)}><span>{s.n}</span><div><b>{s.title || "Untitled"}</b><p>{s.text}</p></div></button>)}</div>;
}
function Message({ m }) {
  const speaking = useStore((s) => s.assistant.speaking === m.id);
  if (m.role === "user") return <div className="asked"><p>{m.text}</p>{SCOPES[m.scope] && <small>{SCOPES[m.scope]}</small>}</div>;
  const copy = () => attempt("Could not copy", async () => { await window.draft.copy(m.text); toast("Copied"); });
  return (
    <div className={cx("said", m.failed && "failed")}>
      <Answer text={m.text} />
      {m.scope === "space" && m.sources?.length > 0 && <Sources sources={m.sources} />}
      {!m.failed && <div className="said-actions">{A.canPlace(m) && <button type="button" className="button small" onClick={() => A.previewPlace(m)}>Insert or Replace…</button>}<button type="button" className="button small" onClick={copy}>Copy</button><button type="button" className="button small" onClick={() => readAloud(m)}>{speaking ? "Stop" : "Read Aloud"}</button></div>}
    </div>
  );
}
function Writing({ streaming: s, scope, loading, local }) {
  const [open, setOpen] = useState(false);
  const idle = !s.answer && !s.thinking;
  const doing = s.step ?? (!local ? (idle ? "Contacting OpenAI…" : "Writing…") : loading ? "Loading the model…" : idle ? (scope === "space" ? "Searching this Space…" : "Reading…") : s.inThought ? "Thinking…" : "Writing…");
  return (
    <div className="said">
      <div className="doing" role="status"><span className="pulse" />{doing}{s.thinking && <button type="button" onClick={() => setOpen(!open)}>{open ? "Hide reasoning" : "Show reasoning"}</button>}</div>
      {open && s.thinking && <p className="thinking">{s.thinking}</p>}
      {s.answer && <Answer text={s.answer} />}
    </div>
  );
}

/* ---------- Before the first question ---------- */

export function ModelFacts({ model }) {
  return <dl className="facts"><dt>Model</dt><dd>{model.name} by Liquid AI ({model.about})</dd><dt>Size</dt><dd>{sizeOf(model.bytes)}</dd><dt>License</dt><dd><button type="button" className="link" onClick={() => attempt("Could not open the link", () => window.draft.openExternal(model.licenseURL))}>LFM Open License v1.0 (open weights)</button></dd></dl>;
}
export const Progress = ({ value, bytes }) => <div className="download"><progress max={1} value={value} aria-label="Download progress" /><span>{sizeOf(value * bytes)} of {sizeOf(bytes)}</span><button type="button" className="button small" onClick={A.cancelDownload}>Cancel</button></div>;

function Install({ info, problem }) {
  const model = A.chosenModel();
  return (
    <div className="setup">
      <h3>A private assistant for your notes</h3>
      <p>Draft can summarize, explain and rewrite your notes, and answer questions about them, with a language model that runs entirely on this computer. No account, no subscription, and your notes are not sent anywhere.</p>
      <ModelFacts model={model} />
      {problem && <p className="warn">{problem}</p>}
      {!info.engine ? <p className="warn">The engine is missing from this copy of Draft. Install llama.cpp (llama-server), then start Draft again.</p>
        : info.downloading !== null ? <Progress value={info.downloading} bytes={model.bytes} />
          : <button type="button" className="button primary" onClick={A.downloadModel}>{problem ? "Try Again" : "Download"} · {sizeOf(model.bytes)}</button>}
      <p className="panel-note">The download comes from Liquid AI’s page on Hugging Face and is checked against its published checksum. After that the Assistant works without a network. You can remove the model in Settings.</p>
    </div>
  );
}
const ConnectCloud = () => <div className="setup"><h3>Connect OpenAI</h3><p>Add your own OpenAI API key in Settings › Assistant. Draft shows you the exact text before each request.</p><button type="button" className="button" onClick={A.openSettings}>Open Assistant Settings</button></div>;

/* ---------- Panel ---------- */

const orbState = ({ streaming: s, scope, speaking }) => (!s ? (speaking ? "composing" : "breathing") : s.inThought ? "solving" : s.answer ? "composing" : scope === "space" ? "searching" : "working");
/** What the Assistant is doing, as a small moving light. */
const Orb = ({ a }) => <span className={`orb ${orbState(a)}`} aria-hidden="true"><i /><i /><i /></span>;

function Composer({ a, local }) {
  const field = useRef(null), running = !!a.streaming;
  useEffect(() => { field.current?.focus(); }, []);
  useLayoutEffect(() => { const f = field.current; f.style.height = "auto"; f.style.height = `${Math.min(f.scrollHeight, 120)}px`; }, [a.draft]);
  const keys = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); A.send(); } };
  return (
    <div className="composer">
      <Segmented label="What the Assistant reads" value={a.scope} options={[{ id: "selection", label: "Selection" }, { id: "document", label: "Document" }, { id: "space", label: "Space" }]} onChange={(scope) => set({ scope, notice: null })} />
      <div className="chips">{CHIPS.map((id) => <button key={id} type="button" className="button small" disabled={running || a.scope === "space"} onClick={() => A.send(id)}>{ACTIONS[id].title}</button>)}</div>
      <div className="ask">
        <textarea ref={field} rows={1} value={a.draft} placeholder={a.scope === "space" ? "Ask about the notes in this Space…" : "Ask about this text…"} aria-label="Message to the Assistant" onInput={(e) => set({ draft: e.currentTarget.value })} onKeyDown={keys} />
        {running ? <IconButton icon="stop" label="Stop" className="round" onClick={A.stopAnswer} /> : <IconButton icon="send" label="Send (Enter)" className="round" disabled={!a.draft.trim()} onClick={() => A.send()} />}
      </div>
      <p className="panel-note">{local ? "Answers come only from the notes you choose and can be wrong. Nothing leaves this computer." : "OpenAI receives only the text you review before sending. Answers may be wrong; API usage may be billed."}</p>
    </div>
  );
}
function Conversation({ a, local }) {
  const box = useRef(null), stick = useRef(true), messages = a.chat?.messages ?? [];
  useLayoutEffect(() => { if (stick.current) box.current.scrollTop = box.current.scrollHeight; }, [a.streaming, messages.length]);
  useLayoutEffect(() => { stick.current = true; }, [messages.length]);
  const loading = !!a.streaming && local && a.info?.loaded !== A.chosenModel().id;
  return (
    <>
      <div ref={box} className="talk" onScroll={(e) => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < NEAR_END; }}>
        {!messages.length && !a.streaming && <div className="hello"><b>Ask about your notes, or pick an action below.</b><p>Selection and Document work on the open document. Space searches every note in this Space and shows which ones it used.</p></div>}
        {messages.map((m) => <Message key={m.id} m={m} />)}
        {a.streaming && <Writing streaming={a.streaming} scope={a.scope} loading={loading} local={local} />}
      </div>
      {a.notice && <p className="notice" role="status"><Icon name="info" size={13} /> {a.notice}</p>}
      <Composer a={a} local={local} />
    </>
  );
}

/** The conversation with its header: beside the page, or filling the window of its own. */
export function Assistant({ floating }) {
  const a = useStore((s) => s.assistant), settings = useSettings(), space = useStore((s) => s.library.space.id), local = settings.assistantProvider !== "openai", model = A.chosenModel();
  useStore((s) => s.editorTick); // the selection decides what can be placed
  useEffect(A.followSpace, [space, settings.assistantProvider]);
  const more = (e) => openMenu(e.currentTarget, [
    { label: "On This Computer", checked: local, run: () => A.chooseProvider("local") }, { label: "OpenAI API", checked: !local, run: () => A.chooseProvider("openai") }, "-",
    { label: "Clear History for This Space", icon: "trash", danger: true, disabled: !a.chat?.messages.length || !!getState().readOnly, run: A.clearHistory }, { label: "Assistant Settings…", icon: "settings", run: A.openSettings },
  ]);
  return (
    <aside className={cx("assistant", floating && "floating")} aria-label="Assistant">
      <header><Orb a={a} /><div><b>Assistant</b><small>{local ? `Runs on this computer · ${model.name}` : `OpenAI API · ${settings.openAIModel}`}</small></div><IconButton icon="more" label="More" onClick={more} />
        <IconButton icon={floating ? "sidebar" : "window"} label={floating ? "Pin to the Window" : "Float in Its Own Window"} onClick={() => setSettings({ assistantPinned: !!floating })} /><IconButton icon="close" label="Close (Ctrl+J)" onClick={A.toggleAssistant} /></header>
      {a.info && (local ? (a.info.installed.includes(model.id) && a.info.engine ? <Conversation a={a} local /> : <Install info={a.info} problem={a.problem} />) : a.info.hasKey ? <Conversation a={a} local={false} /> : <ConnectCloud />)}
    </aside>
  );
}
