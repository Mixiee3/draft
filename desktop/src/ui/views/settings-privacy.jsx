// Settings › Privacy: everything that can leave this computer or needs a permission, its state and how to turn it off (SupportViews.swift).
import { useEffect } from "preact/hooks";
import { refreshInfo } from "../actions/assistant.js";
import { attempt } from "../actions/feedback.js";
import { useSettings, useStore } from "../store.js";
import { Icon } from "../icons.jsx";
import { Group, showSettings } from "./settings-parts.jsx";

const onOff = (on) => (on ? "On" : "Off");
const Item = ({ icon, title, state, text, link, to }) => (
  <div className="option privacy"><Icon name={icon} size={16} /><div><b>{title}<small>{state}</small></b><p>{text}</p>{link && <button type="button" className="link" onClick={typeof to === "string" ? () => showSettings(to) : to}>{link}</button>}</div></div>
);

export function PrivacyPane() {
  const s = useSettings(), dir = useStore((x) => x.vaultDir), sync = useStore((x) => x.sync.on), { info } = useStore((x) => x.assistant);
  useEffect(() => { refreshInfo(); }, []);
  const local = s.assistantProvider !== "openai";
  return (
    <>
      <Group title="Your data" note="Your notes are plain files in this folder on this computer. Draft has no account and no server, and it doesn't collect usage data.">
        <Item icon="drive" title="Vault" state={dir.split(/[\\/]/).at(-1)} text="Where every note, attachment, version and backup lives." link="Show in Files" to={() => attempt("Could not open the folder", window.draft.revealVault)} />
        <Item icon="stats" title="Telemetry" state="None" text="Draft never sends usage data, crash reports or analytics. Report a Problem only saves a file you review." />
        <Item icon="lock" title="Encryption" state="Not by Draft" text="Draft doesn't add its own encryption yet. When your system encrypts its disk, that covers the vault too." />
        <Item icon="sync" title="Sync" state={onOff(sync)} text="Writes encrypted copies into a folder you choose. Draft sends nothing itself; the program that shares that folder between your computers does." link="Sync Settings" to="sync" />
      </Group>
      <Group title="Network (each one off until you turn it on)" note="Nothing else in Draft uses the network.">
        <Item icon="download" title="Update checks" state={s.updateChecks ? "Automatic" : "Only when you ask"} text="Downloads the list of Draft versions from GitHub over HTTPS. Sends nothing about you." link="Update Settings" to="updates" />
        <Item icon="image" title="Online image search" state={onOff(s.onlineImageSearch)} text="Sends your search words to Openverse when you search for a backdrop image." link="Advanced Settings" to="advanced" />
        <Item icon="link" title="Link previews" state={onOff(s.linkPreviews)} text="Loads the title and description of a pasted web address from that website." link="Advanced Settings" to="advanced" />
        <Item icon="effects" title="Assistant" state={local ? "On this computer" : "OpenAI API"} text="The local model never sends notes anywhere. The optional OpenAI mode sends only the context you review before each request." link="Assistant Settings" to="assistant" />
        <Item icon="key" title="OpenAI API key" state={!info?.hasKey ? "Not saved" : info.keySafe ? "Saved in your system’s keyring" : "Kept until you quit"} text="Used only for requests you confirm. Remove it in Assistant settings." link="Assistant Settings" to="assistant" />
        <Item icon="package" title="Assistant model" state={info?.installed.length ? "Downloaded" : "Not downloaded"} text="Downloaded once, only when you click Download; then the Assistant works offline." link="Assistant Settings" to="assistant" />
        <Item icon="type" title="Spelling dictionaries" state="Only when you choose one" text="A language that didn't come with Draft is downloaded once from Google's dictionary server when you pick it. Words you write are checked on this computer." link="Editor Settings" to="editor" />
      </Group>
      <Group title="Agents and permissions" note="Agents talk to Draft on this computer. Every change they want is a proposal you review.">
        <Item icon="bot" title="MCP agents" state={String(Object.keys(s.agentPermissions).length)} text="Codex, Claude Code and other agents: read notes and propose changes; destructive changes need your permission." link="Agents Settings" to="agents" />
        <Item icon="bell" title="Notifications" state={onOff(s.reminders)} text="Task reminders, only when Remind me when tasks are due is on." link="Daily Notes Settings" to="daily" />
      </Group>
    </>
  );
}
