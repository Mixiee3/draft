// The first launch (Onboarding.swift): what Draft is, then writing, the tour or one of the settings.
import { attempt } from "./actions/feedback.js";
import { chooseImport } from "./actions/import.js";
import { finish, startTour } from "./actions/tour.js";
import { Icon } from "./icons.jsx";
import { Modal } from "./modal.jsx";
import { showSettings } from "./views/settings-parts.jsx";

const POINTS = [
  ["folder", "Plain files you own", "Every note is a file in a folder you can open. No account, no cloud, nothing to sign in to."],
  ["layers", "Spaces for each part of life", "Keep work, study and home apart. Each Space has its own notes, tags and tabs."],
  ["type", "Write first, format later", "Just type. Select text for formatting, or type / to add a heading, list, table and more."],
  ["effects", "An optional private Assistant", "Download a 1.6 GB model later if you like. It runs on this computer, works offline, and never sends your notes anywhere."],
  ["offline", "Offline unless you choose", "Update checks, image search, link previews and the OpenAI Assistant are off until you turn them on. Agents like Codex only propose changes you review."],
];
const then = (next) => async () => { await finish(); next(); };
const LINKS = [["Import notes…", then(chooseImport)], ["Show me the folder", () => attempt("Could not open the folder", window.draft.revealVault)], ["Set Up Sync…", then(() => showSettings("sync"))], ["Set Up the Assistant…", then(() => showSettings("assistant"))], ["Privacy", then(() => showSettings("privacy"))]];

/** Draft's own mark: a page on an indigo tile. */
export const DraftMark = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="mark" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7b8cff" /><stop offset="1" stop-color="#5b6cf0" /></linearGradient></defs><rect width="100" height="100" rx="28" fill="url(#mark)" /><rect x="28" y="21" width="44" height="58" rx="7" fill="#fff" />{[24, 30, 30, 30].map((w, i) => <rect key={i} x="35" y={31 + i * 9} width={w} height="4" rx="2" fill="#5b6cf0" opacity=".5" />)}</svg>
);

export function Welcome() {
  return (
    <Modal close={() => finish()} className="welcome" label="Welcome to Draft">
      <DraftMark size={64} />
      <h1>Welcome to Draft</h1><p className="lead">A quiet place to write. Your notes live on this computer.</p>
      <ul>{POINTS.map(([icon, title, text]) => <li key={title}><span><Icon name={icon} size={16} /></span><div><b>{title}</b><p>{text}</p></div></li>)}</ul>
      <button type="button" className="button primary wide" data-first onClick={() => finish({ write: true })}>Start Writing</button>
      <button type="button" className="button wide" onClick={startTour}>Take the 1-minute Tour</button>
      <nav>{LINKS.map(([label, run]) => <button key={label} type="button" className="link" onClick={run}>{label}</button>)}</nav>
    </Modal>
  );
}
