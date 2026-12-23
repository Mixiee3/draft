// Settings › Assistant: where answers come from, the local model and the OpenAI key.
import { useEffect, useState } from "preact/hooks";
import { MODELS } from "../../core/assistant.js";
import * as A from "../actions/assistant.js";
import { attempt } from "../actions/feedback.js";
import { setSettings } from "../actions/save.js";
import { useSettings, useStore } from "../store.js";
import { ModelFacts, Progress, sizeOf } from "../assistant.jsx";
import { CommitInput, Segmented } from "../widgets.jsx";

const Line = ({ title, text, children }) => <div className="option"><div><b>{title}</b>{text && <p>{text}</p>}</div>{children}</div>;

function LocalModel({ info, problem }) {
  const model = A.chosenModel(), installed = info.installed.includes(model.id);
  const state = !info.engine ? "The engine is missing. Install llama.cpp (llama-server), then start Draft again." : problem ?? (info.loaded === model.id ? "Loaded and ready" : installed ? "Downloaded and checked" : "Not downloaded");
  return (
    <>
      <h5>Local model</h5>
      <div className="sheet">
        <Line title="Model"><Segmented label="Model" value={model.id} options={MODELS.map((m) => ({ id: m.id, label: `${m.name} · ${sizeOf(m.bytes)}` }))} onChange={A.chooseModel} /></Line>
        <div className="option"><ModelFacts model={model} /></div>
        <Line title="Status" text={state}>
          {installed ? <><button type="button" className="button small" onClick={() => attempt("Could not open the folder", window.draft.assistantShowModels)}>Show in Files</button><button type="button" className="button small" onClick={A.removeModel}>Remove…</button></>
            : info.downloading !== null ? <Progress value={info.downloading} bytes={model.bytes} /> : <button type="button" className="button small" disabled={!info.engine} onClick={A.downloadModel}>Download</button>}
        </Line>
      </div>
      <p className="panel-note">Models are kept in {info.dir}, outside your vault.</p>
    </>
  );
}
function OpenAI({ info }) {
  const { openAIModel } = useSettings(), [key, setKey] = useState("");
  const save = async (e) => { e.preventDefault(); if (await A.saveKey(key)) setKey(""); };
  return (
    <>
      <h5>OpenAI API</h5>
      <div className="sheet">
        <Line title="Model ID"><CommitInput className="text-input key" aria-label="OpenAI model ID" value={openAIModel} onCommit={(v) => v.trim() && setSettings({ openAIModel: v.trim() })} /></Line>
        <Line title={info.hasKey ? "API key saved" : "No API key"} text={info.keySafe ? "Encrypted with your system’s keyring." : "This system has no keyring, so Draft remembers the key only until you quit."}>{info.hasKey && <button type="button" className="button small" onClick={A.removeKey}>Remove Key</button>}</Line>
        <form className="option" onSubmit={save}><div><input type="password" className="text-input key" autoComplete="off" value={key} placeholder="Paste an OpenAI API key" aria-label="OpenAI API key" onInput={(e) => setKey(e.currentTarget.value)} /></div><button type="submit" className="button small" disabled={!key.trim()}>Save Key</button></form>
      </div>
      <p className="panel-note">Optional, with your own key; OpenAI may bill you. Draft shows the exact text before every request and never puts the key in your vault.</p>
    </>
  );
}

export function AssistantPane() {
  const { info, problem } = useStore((s) => s.assistant), { assistantProvider } = useSettings();
  useEffect(() => { A.refreshInfo(); }, []);
  if (!info) return null;
  return (
    <>
      <h5>Answers come from</h5>
      <div className="sheet"><Line title="Provider" text="On This Computer needs no account and no network."><Segmented label="Provider" value={assistantProvider} options={[{ id: "local", label: "On This Computer" }, { id: "openai", label: "OpenAI API" }]} onChange={A.chooseProvider} /></Line></div>
      <LocalModel info={info} problem={problem} /><OpenAI info={info} />
      <h5>Privacy</h5>
      <p className="panel-note">The local model runs inside Draft on this computer and does not send note content online. If you choose OpenAI API, Draft shows the exact context and conversation before every request. Chat history is saved separately by provider and Space in your vault (assistant/), and Clear History removes the selected conversation.</p>
      <h5>Limits</h5>
      <p className="panel-note">A small local model reads only the context you choose: a selection, the open document (very long ones are cut to what fits), or the most relevant blocks of this Space. It can misread notes or be wrong; check answers against the sources it shows.</p>
    </>
  );
}
