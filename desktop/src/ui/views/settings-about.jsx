// Settings › Data & Storage, Updates, Stats and About.
import { useEffect, useState } from "preact/hooks";
import { liveDocs } from "../../core/library.js";
import { sizeText } from "../../core/text.js";
import { useSettings, useStore } from "../store.js";
import { attempt, confirm } from "../actions/feedback.js";
import { exportMarkdown } from "../actions/export.js";
import { setSettings } from "../actions/save.js";
import { startTour } from "../actions/tour.js";
import { CHANNELS, checkNow } from "../actions/updates.js";
import { BackupArchive } from "./settings-recovery.jsx";
import { Choice, dateTime, Group, Option, showSettings, Small, Toggle } from "./settings-parts.jsx";

const WORDS_PER_MINUTE = 230, SOURCE = "https://github.com/Mixiee3/draft";
const sum = (list, key) => list.reduce((n, m) => n + m[key], 0);
const openLink = (url) => attempt("Could not open the link", () => window.draft.openExternal(url));

export function DataPane() {
  const dir = useStore((s) => s.vaultDir), lib = useStore((s) => s.library), readOnly = useStore((s) => s.readOnly);
  return (
    <>
      <Group title="Where your notes live" note="library.json is the index, docs/ holds one JSON file per document, assets/ holds images, backups/ holds copies made before any format change. It is the same format as Draft for Mac. Do not open one folder in two apps at the same time; to have the same notes on two computers, use Sync.">
        <Option title={dir.split(/[\\/]/).at(-1)} text={dir}><Small onClick={() => attempt("Could not open the folder", window.draft.revealVault)}>Show in Files</Small></Option>
        <Option title="Export everything" text="Markdown files with a lossless draft-export.json"><Small onClick={() => exportMarkdown(liveDocs(lib).map((m) => m.id), "Draft export", true)}>Export…</Small></Option>
      </Group>
      <BackupArchive />
      <Group title="Recovery" note="Check the vault for problems, repair them with a backup first, and browse versions and backups."><Option title="Check, repair and restore" text="Vault Check, attachments, backups and migrations"><Small onClick={() => showSettings("recovery")}>Open Recovery</Small></Option></Group>
      {readOnly && <Group title="Read-only mode"><p className="fact bad">{readOnly}</p></Group>}
    </>
  );
}

const CHANNEL_WARNING = {
  beta: "Beta versions get features earlier and may have bugs. Your notes stay in the same vault; make a backup archive first. You can switch back to Stable, but a newer vault format can't be opened by an older Draft.",
  development: "Development builds are for testing and can break. They never replace a stable Draft on their own; keep a backup archive.",
};
export function UpdatesPane() {
  const { updateChannel } = useSettings(), version = useStore((s) => s.version), { checkedAt } = useStore((s) => s.update), names = Object.fromEntries(CHANNELS);
  const choose = async (channel) => {
    if (channel === "stable" || (await confirm({ title: `Switch to the ${names[channel]} channel?`, text: CHANNEL_WARNING[channel], action: "Switch" }))) setSettings({ updateChannel: channel });
  };
  return (
    <Group title="Software Update" note="Draft only contacts GitHub, where its versions are published, when you click Check for Updates or turn on automatic checks. It sends nothing about you or your notes; the request is an ordinary download of the list of versions.">
      <Option title={`Draft ${version}`} text={checkedAt ? `Last checked ${dateTime(checkedAt)}` : "Not checked in this session"}><Small onClick={checkNow}>Check for Updates…</Small></Option>
      <Toggle name="updateChecks" title="Check for updates automatically" text="Once a day while Draft is open. Off: Draft never contacts the update server on its own." />
      <Option title="Update channel" text="Stable is recommended. Beta gets new features earlier and may have bugs. Development is for testing builds."><Choice label="Update channel" value={updateChannel} options={CHANNELS} onChange={choose} /></Option>
    </Group>
  );
}

export function StatsPane() {
  const docs = liveDocs(useStore((s) => s.library)), words = sum(docs, "words"), [size, setSize] = useState(null);
  useEffect(() => { attempt("Could not measure the vault", window.draft.vaultSize).then(setSize); }, []);
  const rows = [["Documents", docs.filter((m) => !m.parentDocId).length], ["Nested pages", docs.filter((m) => m.parentDocId).length], ["Blocks", sum(docs, "blocks")], ["Words", words]];
  return (
    <Group>
      <Option title="Storage on disk"><span>{size == null ? "Measuring…" : sizeText(size)}</span></Option>
      {rows.map(([l, n]) => <Option key={l} title={l}><span>{n.toLocaleString()}</span></Option>)}
      <Option title="Reading time"><span>{Math.max(1, Math.floor(words / WORDS_PER_MINUTE)).toLocaleString()} min</span></Option>
    </Group>
  );
}

export function AboutPane() {
  const version = useStore((s) => s.version);
  return (
    <>
      <Group title="Draft" note="No account, no cloud, no tracking.">
        <Option title={`Version ${version}`} text="Draft for Linux and Windows. Free software under the AGPL-3.0."><Small onClick={() => openLink(SOURCE)}>Source</Small></Option>
        <Option title="Welcome and tour" text="See the short introduction to Draft again."><Small onClick={startTour}>Replay Tour</Small></Option>
        <Option title="Third-party notices" text="Fonts, icons, the editor and the Assistant's engine, with their licenses."><Small onClick={() => attempt("Could not open the notices", window.draft.showNotices)}>Open</Small></Option>
      </Group>
    </>
  );
}
