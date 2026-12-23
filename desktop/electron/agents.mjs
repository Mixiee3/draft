// Agent proposals as the page sees them. The page shows and applies them; this side reads and writes their files.
import { app } from "electron";
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { FILE_ACTIONS, validateProposal } from "../src/core/agents/edits.js";
import { checkFile } from "../src/core/agents/files.js";
import { AgentStore, libraryRevision, revisionOf } from "../src/core/agents/store.js";

const OUTCOMES = ["accepted", "rejected", "stale", "failed"], SHOWN = 30;

export function agentCalls({ vault, server }) {
  const store = new AgentStore(vault.dir);
  const pending = async (id) => { const p = await store.load(id); if (p.status !== "pending") throw new Error("This proposal was already decided."); return p; };
  return {
    agentPending: () => store.pending(),
    /** What the files say now: the same revisions the MCP server reads. */
    agentRevisions: async (ids) => {
      if (!Array.isArray(ids)) throw new Error("Invalid argument");
      return { library: libraryRevision(await store.library()), docs: Object.fromEntries(await Promise.all(ids.map(async (id) => [id, revisionOf(await store.doc(id))]))) };
    },
    agentSettle: async (id, status, result) => {
      if (!OUTCOMES.includes(status) || typeof result !== "string") throw new Error("Invalid argument");
      await store.save({ ...(await pending(id)), status, result: result.slice(0, 2_000) });
    },
    /** Copies a proposed file into the vault, but only the file that was proposed, unchanged since then. */
    agentTakeFile: async (id, index) => {
      const edit = validateProposal(await pending(id)).edits[index];
      if (!FILE_ACTIONS.has(edit?.action)) throw new Error("Invalid argument");
      const file = await checkFile(edit.value, edit.action);
      if (file.sha256 !== edit.expectedText) throw new Error(`“${file.name}” changed after the proposal was made.`);
      return { assetId: await vault.putAsset(file.data, file.ext), name: file.name, size: file.size };
    },
    agentActivity: async () => (await store.activity()).slice(-SHOWN).reverse(),
    agentClearActivity: () => store.clearActivity(),
    /** How an agent starts the server. An AppImage is mounted somewhere else each time, so it gets a copy in a fixed place. */
    agentServer: () => {
      const run = { command: process.env.APPIMAGE || process.execPath, script: server };
      if (process.env.APPIMAGE) {
        run.script = path.join(app.getPath("userData"), "draft-mcp.mjs");
        mkdirSync(path.dirname(run.script), { recursive: true });
        copyFileSync(server, run.script);
      }
      return { command: run.command, args: [run.script, "--vault", path.resolve(vault.dir)], env: { ELECTRON_RUN_AS_NODE: "1" } };
    },
  };
}
