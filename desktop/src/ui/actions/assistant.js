// The Assistant: gathers the text it may read, streams an answer, and puts results into the note only after a preview.
import { ACTIONS, chatTurns, cited, forCloud, message, modelById, partTurns, prepare, readsInParts, splitText, ThinkSplitter } from "../../core/assistant.js";
import { findBlock, nodeText } from "../../core/blocks.js";
import { liveDocs, titleOf } from "../../core/library.js";
import { markdownToBlocks } from "../../core/mdparse.js";
import { rank } from "../../core/rank.js";
import { newId } from "../../core/ids.js";
import { getState, setState } from "../store.js";
import { attempt, confirm, toast } from "./feedback.js";
import { activeEditor, ensureDoc, setSettings } from "./save.js";
import { stopSpeaking } from "./speech.js";
import { activeView, openDoc, openView } from "./tabs.js";

const ANSWER_TOKENS = 1536, NOTE_TOKENS = 640, NOTE_CHARS = 900, SOURCES = 10, SOURCE_CHARS = 900, PAINT_MS = 60, EDITOR_MS = 3_000;
/** Blocks Markdown cannot carry: replacing them would lose them. */
const KEPT_OUT = new Set(["image", "file", "pageCard", "linkPreview", "collection", "unknownBlock"]);
const api = window.draft, now = () => getState().assistant, settings = () => getState().library.settings, spaceId = () => getState().library.space.id;
const set = (patch) => setState((s) => ({ assistant: { ...s.assistant, ...patch } }));
const problemText = (e) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
const openDocId = () => { const v = activeView(getState().library); return v.kind === "doc" ? v.docId : null; };
export const isLocal = () => settings().assistantProvider !== "openai";
export const chosenModel = () => modelById(settings().assistantModel);

/* ---------- Opening, models, provider ---------- */

let current = null; // the answer being written: { id, splitter, target }
export async function refreshInfo() { const info = await attempt("Assistant", api.assistantInfo); if (info) set({ info }); }

async function syncChat() {
  const space = spaceId(), provider = isLocal() ? "local" : "openai", { chat } = now();
  if (chat?.spaceId === space && chat.provider === provider) return;
  stopAnswer();
  const loaded = await attempt("Could not read the Assistant's history", () => api.loadChat(space, provider));
  if (loaded && space === spaceId()) set({ chat: loaded, notice: null });
}
export function watchAssistant() {
  api.on("assistant", (event) => {
    if (event.progress !== undefined) { const { info } = now(); if (info?.downloading != null) set({ info: { ...info, downloading: event.progress } }); return; }
    if (event.run !== current?.id) return;
    if (event.loaded) { set({ info: { ...now().info, loaded: chosenModel().id } }); return; }
    current.splitter.feed(event.piece);
    paint();
  });
}
export async function toggleAssistant() {
  if (now().open) { stopAnswer(); stopSpeaking(); set({ open: false }); await attempt("Assistant", api.assistantUnload); return; }
  set({ open: true, notice: null, scope: !openDocId() ? "space" : activeEditor()?.editor.textRange() ? "selection" : "document" });
  await Promise.all([refreshInfo(), syncChat()]);
}
/** The open Space or provider changed while the panel shows. */
export const followSpace = () => { if (now().open) syncChat(); };

export async function chooseProvider(assistantProvider) {
  stopAnswer();
  setSettings({ assistantProvider });
  await Promise.all([refreshInfo(), syncChat()]);
}
export async function chooseModel(assistantModel) { stopAnswer(); setSettings({ assistantModel }); await attempt("Assistant", api.assistantUnload); await refreshInfo(); }
export async function downloadModel() {
  set({ problem: null, info: { ...now().info, downloading: 0 } });
  try { await api.assistantDownload(chosenModel().id); } catch (e) { set({ problem: problemText(e) }); }
  await refreshInfo();
}
export const cancelDownload = () => api.assistantCancelDownload();
export async function removeModel() {
  const { id, name } = chosenModel();
  if (!(await confirm({ title: `Remove ${name}?`, text: "You can download it again later. Your conversations stay.", action: "Remove", danger: true }))) return;
  stopAnswer();
  await attempt("Could not remove the model", () => api.assistantRemoveModel(id));
  await refreshInfo();
}
export async function saveKey(key) {
  const kept = await attempt("Could not save the key", () => api.assistantSaveKey(key));
  if (kept !== undefined) toast(kept ? "Key saved" : "Key kept until you quit Draft");
  await refreshInfo();
  return kept !== undefined;
}
export async function removeKey() { await attempt("Could not remove the key", api.assistantRemoveKey); await refreshInfo(); }
export async function clearHistory() {
  if (!(await confirm({ title: "Clear this conversation?", text: "Only the Assistant's history for this Space is removed.", action: "Clear", danger: true }))) return;
  stopAnswer();
  const { chat } = now();
  await attempt("Could not clear it", async () => { await api.deleteChat(chat.spaceId, chat.provider); set({ chat: { ...chat, messages: [] }, notice: null }); });
}
export const openSettings = () => { setState({ settingsPane: "assistant" }); openView({ kind: "settings" }); };

/* ---------- What it reads ---------- */

async function spaceSources(question) {
  const { library, index } = getState(), titles = Object.fromEntries(liveDocs(library).map((m) => [m.id, titleOf(m)]));
  const entries = Object.fromEntries(Object.entries(index.entries).filter(([id]) => titles[id]));
  const query = question || titles[openDocId()] || "";
  return Promise.all(rank(query, entries, titles, { limit: SOURCES }).map(async (h, i) => {
    const doc = await ensureDoc(h.docId), block = doc && findBlock(doc.content, h.blockId);
    return { n: i + 1, docId: h.docId, blockId: h.blockId, title: titles[h.docId], text: ((block && nodeText(block)) || h.text).slice(0, SOURCE_CHARS) };
  }));
}
/** The request and, for the open note, the place its result may go. Throws what the user should know. */
async function gather(action, scope, question) {
  if (scope === "space") return { request: { action, scope, question, retrieved: await spaceSources(question) }, target: null };
  const docId = openDocId(), entry = activeEditor();
  if (!docId || entry?.id !== docId) throw new Error("Open a document first, or ask about this Space.");
  const range = entry.editor.textRange(scope === "document");
  if (!range) throw new Error("Select some text in the document first.");
  const slice = entry.editor.sliceOf(range), text = entry.editor.markdownOf(slice).trim();
  if (!text) throw new Error("There is no text to work with yet.");
  return { request: { action, scope, question, text, docId, title: titleOf(getState().library.docs[docId]) }, target: { docId, range, slice, original: text } };
}

/* ---------- Asking ---------- */

export async function send(action = "ask") {
  const { streaming, draft, scope, info } = now(), question = draft.trim();
  if (streaming || (action === "ask" && !question)) return;
  if (isLocal() && !info?.installed.includes(chosenModel().id)) { set({ notice: "Download the model first." }); return; }
  if (!isLocal() && !info?.hasKey) { set({ notice: "Add an OpenAI API key in Settings › Assistant first." }); return; }
  set({ streaming: { thinking: "", answer: "", inThought: false }, notice: null });
  try {
    await syncChat();
    const { request, target } = await gather(action, scope, question);
    const prepared = prepare(request, scope === "space" ? chatTurns(now().chat) : []);
    if (isLocal()) { await answerLocally({ request, target, prepared }); return; }
    set({ streaming: null });
    setState({ overlay: { kind: "assistantConsent", ask: { request, target, prepared: { ...prepared, turns: forCloud(prepared.turns) }, spaceId: spaceId() } } });
  } catch (e) { set({ streaming: null, notice: problemText(e) }); }
}

function begin({ request, target }) {
  const label = request.action === "ask" ? request.question : ACTIONS[request.action].title + (request.question ? `: ${request.question}` : "");
  const { chat } = now();
  current = { id: newId("run_"), splitter: new ThinkSplitter(), target };
  set({ chat: { ...chat, messages: [...chat.messages, message("user", label, { action: request.action, scope: request.scope })] }, draft: "", streaming: { thinking: "", answer: "", inThought: false } });
  return current;
}
let painted = 0;
function paint() {
  if (Date.now() - painted < PAINT_MS) return;
  painted = Date.now();
  const { thinking, answer, inThought } = current.splitter;
  set({ streaming: { thinking, answer, inThought } });
}

/** A long document: short notes on every part, then the answer from those notes. Null when stopped. */
async function readParts(run, request) {
  const parts = splitText(request.text), notes = [];
  set({ notice: `Reads all of this document in ${parts.length} parts and combines the notes from each.` });
  for (const [i, part] of parts.entries()) {
    set({ streaming: { thinking: "", answer: "", inThought: true, step: `Reading part ${i + 1} of ${parts.length}…` } });
    const splitter = run.splitter = new ThinkSplitter();
    const { stopped } = await api.assistantAsk(run.id, chosenModel().id, partTurns(request, part, i, parts.length), NOTE_TOKENS);
    if (stopped || current !== run) return null;
    splitter.finish(); // when the budget ran out while it was thinking, the thoughts still hold the facts
    notes.push(`Part ${i + 1}: ${(splitter.answer || splitter.thinking.slice(-NOTE_CHARS)).trim()}`);
  }
  run.splitter = new ThinkSplitter();
  return prepare({ ...request, text: notes.join("\n\n"), title: `${request.title}, notes from all ${parts.length} parts` }).turns;
}
async function answerLocally({ request, target, prepared }) {
  const run = begin({ request, target });
  await finish(run, request, prepared, async () => {
    const inParts = readsInParts(request);
    if (!inParts && prepared.share < 1) set({ notice: `This is longer than the model can read at once; it used the first ${Math.floor(prepared.share * 100)}%.` });
    const turns = inParts ? await readParts(run, request) : prepared.turns;
    return turns ? api.assistantAsk(run.id, chosenModel().id, turns, ANSWER_TOKENS) : { stopped: true };
  });
}
export async function sendToOpenAI({ request, target, prepared, spaceId: space }) {
  setState({ overlay: null });
  if (isLocal() || space !== spaceId() || now().streaming) return;
  const run = begin({ request, target });
  await finish(run, request, prepared, () => api.assistantAskOpenAI(run.id, settings().openAIModel, prepared.turns));
}

const targets = new Map(); // message id → where its result belongs
async function finish(run, request, prepared, work) {
  let stopped = false, failure = null;
  try { ({ stopped } = await work()); } catch (e) { failure = problemText(e); }
  if (current !== run) return;
  current = null;
  const { answer, thinking } = run.splitter.finish(), text = answer.trim();
  const said = failure ?? (stopped ? (text ? `${text}\n\n(Stopped.)` : "Stopped.") : text || (thinking ? "The model ran out of room before answering. Try a shorter request." : "The model gave no answer."));
  const failed = failure !== null || stopped || !text, used = cited(text, prepared.sources.length);
  const sources = request.scope === "space" ? prepared.sources.filter((s) => used.includes(s.n)) : prepared.sources;
  const reply = message("assistant", said, { action: request.action, scope: request.scope, ...(sources.length && { sources }), ...(failed && { failed }) });
  if (run.target && ACTIONS[request.action].edits && !failed) targets.set(reply.id, run.target);
  const chat = { ...now().chat, messages: [...now().chat.messages, reply] };
  set({ chat, streaming: null });
  if (!getState().readOnly) await attempt("Could not save the conversation", () => api.saveChat(chat));
  await refreshInfo();
}
export function stopAnswer() { if (current) api.assistantStop(); else set({ streaming: null }); }

/* ---------- Into the note ---------- */

export const canPlace = (m) => m.role === "assistant" && !m.failed && ACTIONS[m.action]?.edits === true && (targets.has(m.id) || openDocId() !== null) && !getState().readOnly;

async function editorOf(docId) {
  if (openDocId() !== docId) await openDoc(docId);
  for (const end = Date.now() + EDITOR_MS; Date.now() < end; await new Promise((r) => requestAnimationFrame(r))) if (activeEditor()?.id === docId) return activeEditor().editor;
  throw new Error("The document could not be opened.");
}
const holdsMore = (slice) => { let found = false; slice.descendants((n) => { found ||= KEPT_OUT.has(n.type.name); return !found; }); return found; };

/** Replace is offered only while the original text is still there, unchanged. */
export const previewPlace = (m) => attempt("Could not prepare the change", async () => {
  const target = targets.get(m.id), docId = target?.docId ?? openDocId(), editor = await editorOf(docId);
  const same = !!target && !!editor.sliceOf(target.range)?.eq(target.slice), whole = same && holdsMore(target.slice);
  const range = same ? target.range : editor.textRange() ?? cursorBlock(editor);
  const why = whole ? "The original holds pictures, files or pages that a rewrite would lose, so the result can only be inserted below it." : "The original text changed or isn't selected, so the result can only be inserted after the selection or cursor.";
  setState({ overlay: { kind: "assistantPreview", preview: { docId, range, slice: editor.sliceOf(range), original: target?.original ?? "", text: m.text, replace: same && !whole, why } } });
});
function cursorBlock(editor) {
  const { $from } = editor.state.selection;
  return $from.depth ? { from: $from.before(1), to: $from.after(1) } : editor.textRange(true);
}
export const place = (preview, replace) => attempt("Could not change the document", async () => {
  setState({ overlay: null });
  const editor = await editorOf(preview.docId);
  if (!editor.sliceOf(preview.range)?.eq(preview.slice)) throw new Error("The document changed meanwhile. Open the preview again.");
  editor.placeBlocks(markdownToBlocks(preview.text), preview.range, replace && preview.replace);
  const after = editor.state.doc;
  toast(replace ? "Text replaced" : "Text inserted", { label: "Undo", run: () => { if (activeEditor()?.editor === editor && editor.state.doc.eq(after)) editor.undo(); else toast("The document changed since. Use Ctrl+Z in it."); } });
});
