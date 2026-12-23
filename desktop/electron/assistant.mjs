// What the page may ask of the Assistant: models, one answer at a time, the OpenAI key and saved conversations.
import { app, shell } from "electron";
import os from "node:os";
import path from "node:path";
import { MODELS, PROVIDERS } from "../src/core/assistant.js";
import { findEngine, Engine } from "./engine.mjs";
import { ModelStore } from "./models.mjs";
import { askOpenAI, KeyStore } from "./openai.mjs";

const PROGRESS_MS = 200, MAX_TURNS = 20, MAX_TURN_CHARS = 200_000, MAX_ANSWER = 4_096, ROLES = ["system", "user", "assistant"];
const bad = () => { throw new Error("Invalid argument"); };
const modelOf = (id) => MODELS.find((m) => m.id === id) ?? bad();
const provider = (p) => (PROVIDERS.includes(p) ? p : bad());
const turnsOf = (list) => (Array.isArray(list) && list.length && list.length <= MAX_TURNS && list.every((t) => ROLES.includes(t?.role) && typeof t.text === "string" && t.text.length <= MAX_TURN_CHARS) ? list : bad());

export function assistantCalls({ vault, dir, engineDirs, window }) {
  const store = new ModelStore(process.env.DRAFT_MODELS_DIR || dir), binary = findEngine(engineDirs), engine = new Engine(binary);
  const keys = new KeyStore(path.join(app.getPath("userData"), "openai-key"));
  const send = (event) => { const w = window(); if (w && !w.isDestroyed()) w.webContents.send("draft:assistant", event); };
  let running = null;
  app.on("will-quit", () => { running?.abort(); store.cancel(); engine.stop(); });

  const info = () => ({
    engine: binary !== null, dir: store.dir, downloading: store.progress, hasKey: keys.load() !== null, keySafe: keys.safe,
    installed: MODELS.filter((m) => store.installed(m)).map((m) => m.id), loaded: MODELS.find((m) => engine.loaded(store.path(m)))?.id ?? null,
  });
  /** One answer. `run` marks its pieces, so the page can ignore those of an answer it stopped. */
  const answer = async (run, work) => {
    if (typeof run !== "string") bad();
    if (running) throw new Error("The Assistant is still answering.");
    const abort = running = new AbortController();
    try { await work({ signal: abort.signal, onPiece: (piece) => send({ run, piece }) }); return { stopped: false }; } catch (e) {
      if (abort.signal.aborted) return { stopped: true };
      throw e;
    } finally { running = null; }
  };
  return {
    assistantInfo: info,
    assistantDownload: async (id) => {
      const model = modelOf(id);
      if (os.totalmem() < model.memory * 0.9) throw new Error(`${model.name} needs ${model.memory / 2 ** 30} GB of memory. Choose the smaller model.`); // firmware reserves a part of it
      let last = 0;
      await store.download(model, (progress) => { if (Date.now() - last > PROGRESS_MS) { last = Date.now(); send({ progress }); } });
      return info();
    },
    assistantCancelDownload: () => store.cancel(),
    assistantRemoveModel: async (id) => { const model = modelOf(id); if (engine.loaded(store.path(model))) engine.stop(); await store.remove(model); return info(); },
    assistantShowModels: () => shell.openPath(store.dir),
    assistantAsk: (run, id, turns, maxTokens) => {
      const model = modelOf(id), list = turnsOf(turns);
      if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > MAX_ANSWER) bad();
      if (!binary) throw new Error("The engine is missing. Install llama.cpp (llama-server), then start Draft again.");
      if (!store.installed(model)) throw new Error("Download the model first.");
      return answer(run, async (options) => {
        await engine.load(store.path(model));
        if (options.signal.aborted) return;
        send({ run, loaded: true });
        await engine.generate(list, { ...options, maxTokens });
      });
    },
    assistantAskOpenAI: (run, model, turns) => {
      const list = turnsOf(turns), key = keys.load();
      if (typeof model !== "string" || !/^[\w.:-]{1,100}$/.test(model)) throw new Error("Enter a model ID in Settings › Assistant.");
      if (!key) throw new Error("Add an OpenAI API key in Settings › Assistant.");
      return answer(run, (options) => askOpenAI(list, { ...options, model, key }));
    },
    assistantStop: () => running?.abort(),
    assistantUnload: () => { running?.abort(); engine.stop(); },
    assistantSaveKey: (key) => keys.save(key),
    assistantRemoveKey: () => keys.remove(),
    loadChat: (space, p) => vault.loadChat(space, provider(p)),
    saveChat: (chat) => vault.saveChat(chat),
    deleteChat: (space, p) => vault.deleteChat(space, provider(p)),
  };
}
