// Check for Updates…: the version found with its notes, the download and the choice when to install (UpdateViews.swift). What's New after it.
import { sizeText } from "../core/text.js";
import { useSettings, useStore } from "./store.js";
import * as U from "./actions/updates.js";
import { closeWhatsNew } from "./actions/tour.js";
import { Icon } from "./icons.jsx";
import { Modal } from "./modal.jsx";
import { NOTES } from "./releasenotes.js";
import { Fact, showSettings } from "./views/settings-parts.jsx";
import { DraftMark } from "./welcome.jsx";

const Button = ({ primary, ...rest }) => <button type="button" className={primary ? "button primary" : "button"} {...rest} />;

function Found({ item, channel }) {
  const facts = [item.date && `Released ${item.date}`, item.size && sizeText(item.size), channel].filter(Boolean);
  return <><h4>Draft {item.version} is available</h4><p className="panel-note">{facts.join(" · ")}</p>{item.notes.length > 0 && <div className="sheet notes"><b>What’s new</b><ul>{item.notes.map((n) => <li key={n}>{n}</li>)}</ul></div>}</>;
}
function Body({ u, channel }) {
  switch (u.phase) {
    case "none": return <Fact icon="taskCheck" tone="good">Draft is up to date.</Fact>;
    case "failed": return <Fact icon="warning" tone="bad">{u.problem}</Fact>;
    case "available": return <><Found item={u.found} channel={channel} />{!u.found.canInstall && <p className="panel-note">Open its page, download the installer and run it. Your notes stay.</p>}</>;
    case "downloading": return <div className="download"><progress max={1} value={u.progress} aria-label="Downloading…" /><span>{Math.round(u.progress * 100)} %</span></div>;
    case "ready": return <><Found item={u.found} channel={channel} /><Fact icon="taskCheck">Downloaded; it matches the checksum published with this version.</Fact></>;
    default: return <p className="doing" role="status"><span className="pulse" /> Checking for updates…</p>;
  }
}
function Buttons({ u }) {
  if (u.phase === "available") return <><Button onClick={U.skip}>Skip This Version</Button><Button onClick={U.close}>Remind Me Later</Button>{u.found.canInstall ? <Button primary data-first onClick={U.download}>Download</Button> : <Button primary data-first onClick={U.openPage}>Open Download Page</Button>}</>;
  if (u.phase === "downloading") return <Button onClick={U.cancelDownload}>Cancel Download</Button>;
  if (u.phase === "ready") return <><Button onClick={U.close}>Remind Me Later</Button><Button onClick={U.installOnQuit}>Install on Quit</Button><Button primary data-first onClick={U.installNow}>Quit and Install</Button></>;
  return <Button data-first onClick={U.close}>Close</Button>;
}
export function UpdateSheet() {
  const u = useStore((s) => s.update), version = useStore((s) => s.version), channel = Object.fromEntries(U.CHANNELS)[useSettings().updateChannel] ?? "Stable";
  return (
    <Modal close={U.close} className="update" label="Software Update">
      <header><DraftMark size={40} /><div><h3>Software Update</h3><small>Draft {version} · {channel}</small></div></header>
      <Body u={u} channel={channel} />
      <div className="buttons"><Buttons u={u} /></div>
    </Modal>
  );
}

export function WhatsNew() {
  const version = useStore((s) => s.version), notes = NOTES[version];
  return (
    <Modal close={closeWhatsNew} className="update whats-new" label={`What's New in Draft ${version}`}>
      <h3>What's New in Draft {version}</h3>
      {notes && <><h4>{notes.title}</h4><ul className="points">{notes.points.map((p) => <li key={p}><Icon name="effects" size={15} /><span>{p}</span></li>)}</ul></>}
      <div className="buttons"><Button onClick={() => { closeWhatsNew(); showSettings("help"); }}>Open Help</Button><Button primary data-first onClick={closeWhatsNew}>Continue</Button></div>
    </Modal>
  );
}
