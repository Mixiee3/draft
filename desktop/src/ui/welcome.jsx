// The first launch: a few choices, all of them optional and also in Settings.
import { useEffect } from "preact/hooks";
import * as A from "./actions/assistant.js";
import { setSettings } from "./actions/save.js";
import { openView } from "./actions/tabs.js";
import { Progress, sizeOf } from "./assistant.jsx";
import { Modal } from "./overlays.jsx";
import { setState, useSettings, useStore } from "./store.js";
import { Segmented } from "./widgets.jsx";

const THEMES = [{ id: "system", label: "System" }, { id: "light", label: "Light" }, { id: "dark", label: "Dark" }];
const close = () => setState({ overlay: null });
const openSync = () => { setState({ overlay: null, settingsPane: "sync" }); openView({ kind: "settings" }); };
const Choice = ({ title, text, children }) => <div className="option"><div><b>{title}</b><p>{text}</p></div>{children}</div>;

function AssistantChoice() {
  const { info, problem } = useStore((s) => s.assistant), model = A.chosenModel();
  useEffect(() => { A.refreshInfo(); }, []);
  if (!info?.engine) return null;
  const ready = info.installed.includes(model.id);
  return (
    <Choice title="Assistant" text={problem ?? "Answers questions about your notes on this computer. It needs a one-time download, from Hugging Face."}>
      {ready ? <span>Ready</span> : info.downloading !== null ? <Progress value={info.downloading} bytes={model.bytes} /> : <button type="button" className="button small" onClick={A.downloadModel}>Download · {sizeOf(model.bytes)}</button>}
    </Choice>
  );
}

export function Welcome() {
  const { theme } = useSettings(), dir = useStore((s) => s.vaultDir);
  return (
    <Modal close={close} className="agent welcome" label="Welcome to Draft">
      <div className="panel-head"><h3>Welcome to Draft</h3></div>
      <p>Your notes are plain files in {dir}. Everything here can be changed later in Settings.</p>
      <div className="sheet">
        <Choice title="Theme" text="Light, dark, or like the rest of your system."><Segmented label="Theme" value={theme} options={THEMES} onChange={(id) => setSettings({ theme: id })} /></Choice>
        <Choice title="Sync" text="Already use Draft on another computer? Keep both the same."><button type="button" className="button small" onClick={openSync}>Set Up Sync…</button></Choice>
        <AssistantChoice />
      </div>
      <div className="buttons"><button type="button" className="button primary" data-first onClick={close}>Start Writing</button></div>
    </Modal>
  );
}
