// The installer's page: one step at a time, one main button.
import "./css/installer.css";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import icon from "../../assets/icon.png";
import { reasonOf } from "./i18n.js";

const api = window.installer;
const reason = reasonOf;
const close = () => api.close();
const Button = ({ primary, ...rest }) => <button type="button" className={primary ? "primary" : ""} {...rest} />;

function offer({ installed, version }) {
  if (!installed) return { title: "Install Draft", text: "A quiet place to think. Your notes stay on this computer as plain files you own.", action: "Install" };
  if (installed === version) return { title: "Draft is installed", text: `Version ${version} is already on this computer.`, action: "Install Again" };
  return { title: "Update Draft", text: `Version ${installed} is installed. This replaces it with ${version}. Your notes stay as they are.`, action: "Update" };
}

function Ready({ state, install, open }) {
  const { title, text, action } = offer(state), current = state.installed === state.version;
  return (
    <>
      <h1>{title}</h1><p>{text}</p>
      <div className="buttons">{current && <Button primary onClick={open}>Open Draft</Button>}<Button primary={!current} onClick={install}>{action}</Button></div>
      <small>Version {state.version} · for your user only, no password needed</small>
    </>
  );
}
function Working({ share, removing }) {
  const percent = Math.round(share * 100);
  return <><h1>{removing ? "Removing Draft…" : "Installing Draft…"}</h1><p>{removing ? "This takes a moment." : `${percent} %`}</p>{!removing && <div className="bar" role="progressbar" aria-label="Installing" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${percent}%` }} /></div>}</>;
}
const Done = ({ open }) => <><h1>Draft is ready</h1><p>You will find it in your app launcher. The downloaded file is no longer needed.</p><div className="buttons"><Button primary onClick={open}>Open Draft</Button><Button onClick={close}>Close</Button></div></>;
const Remove = ({ state, remove }) => <><h1>Uninstall Draft?</h1><p>The app goes away. Your notes stay in this folder:</p><p><span className="path">{state.vault}</span></p><div className="buttons"><Button primary onClick={remove}>Uninstall</Button><Button onClick={close}>Cancel</Button></div></>;
const Removed = ({ state }) => <><h1>Draft was removed</h1><p>Your notes are still in this folder:</p><p><span className="path">{state.vault}</span></p><div className="buttons"><Button primary onClick={close}>Close</Button></div></>;

function App() {
  const [state, setState] = useState(null), [step, setStep] = useState("ready"), [share, setShare] = useState(0), [problem, setProblem] = useState(null);
  const refresh = () => api.state().then(setState, (e) => setProblem(reason(e)));
  useEffect(() => { api.onProgress(setShare); refresh(); }, []);
  const work = (job, next) => async () => {
    setProblem(null); setShare(0); setStep("working");
    try { await job(); setStep(next); } catch (e) { setProblem(reason(e)); setStep("ready"); refresh(); }
  };
  const open = () => api.open().catch((e) => setProblem(`Draft could not be opened: ${reason(e)}`));
  return (
    <main>
      <button type="button" className="close" aria-label="Close" disabled={step === "working"} onClick={close}>✕</button>
      <img src={icon} alt="" width={104} height={104} />
      {state && step === "ready" && (state.removing ? <Remove state={state} remove={work(api.uninstall, "removed")} /> : <Ready state={state} install={work(api.install, "done")} open={open} />)}
      {step === "working" && <Working share={share} removing={state.removing} />}
      {step === "done" && <Done open={open} />}{step === "removed" && <Removed state={state} />}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </main>
  );
}
render(<App />, document.getElementById("app"));
