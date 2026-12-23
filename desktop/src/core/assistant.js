// The Assistant's prompts, answers and saved conversations, as in Draft for Mac (Assistant.swift, ModelStore.swift).
import { newId, nowMs } from "./ids.js";
import { isObject } from "./json.js";

const HF = "https://huggingface.co/LiquidAI", GB = 2 ** 30;
/** Open-weight models, pinned to a revision and checked against `sha256` before use. */
export const MODELS = [
  { id: "lfm2.5-2.6b-qad-q4", name: "LFM2.5 2.6B", file: "LFM2.5-2.6B-QAD-Q4_0.gguf", url: `${HF}/LFM2.5-2.6B-GGUF/resolve/e7caca5d835a3901a8e0d63e94009429bafafdfc/LFM2.5-2.6B-QAD-Q4_0.gguf`,
    sha256: "a247afd6414918eac8e520a9e6137dc271235461ecbe1180462221d5b8d40b03", bytes: 1_593_894_944, about: "2.6B reasoning model, 4-bit (QAD Q4_0)", licenseURL: `${HF}/LFM2.5-2.6B-GGUF/blob/e7caca5d835a3901a8e0d63e94009429bafafdfc/LICENSE`, memory: 8 * GB },
  { id: "lfm2.5-1.2b-q4km", name: "LFM2.5 1.2B Instruct", file: "LFM2.5-1.2B-Instruct-Q4_K_M.gguf", url: `${HF}/LFM2.5-1.2B-Instruct-GGUF/resolve/8ed288026e23958ad9dfa92d53ed773a8eee7125/LFM2.5-1.2B-Instruct-Q4_K_M.gguf`,
    sha256: "b1b3de114215d9507409a662a501a631095a479a419584e8a2ded6304b19b4f5", bytes: 730_895_168, about: "1.2B, 4-bit (Q4_K_M); faster, less careful", licenseURL: `${HF}/LFM2.5-1.2B-Instruct-GGUF/blob/8ed288026e23958ad9dfa92d53ed773a8eee7125/LICENSE`, memory: 4 * GB },
];
export const modelById = (id) => MODELS.find((m) => m.id === id) ?? MODELS[0];
export const PROVIDERS = ["local", "openai"];
export const SCOPES = { selection: "Selected Text", document: "This Document", space: "This Space" };

/* ---------- Prompts ---------- */

/** `edits`: the result is meant to go back into the note. */
export const ACTIONS = {
  ask: { title: "Ask", edits: false },
  summarize: { title: "Summarize", edits: true, instruction: "Summarize the text below in a few short bullet points. Keep names, numbers and decisions exact." },
  explain: { title: "Explain", edits: false, instruction: "Explain the text below in plain language for someone new to the topic. Keep it short." },
  rewrite: { title: "Rewrite", edits: true, instruction: "Rewrite the text below so it reads clearly and naturally. Keep its meaning, facts, Markdown structure (headings, lists, tasks, links) and language. Return only the rewritten text." },
  shorten: { title: "Shorten", edits: true, instruction: "Make the text below about half as long. Keep its meaning, key facts, Markdown structure and language. Return only the shortened text." },
  expand: { title: "Expand", edits: true, instruction: "Expand the text below with more detail and smoother transitions, without inventing facts, names or numbers. Keep its Markdown structure and language. Return only the expanded text." },
  outline: { title: "Outline", edits: true, instruction: "Draft a Markdown outline (headings and bullet points) for a document about the text below. Return only the outline." },
};
export const PROMPT_TOKENS = 5200, PART_TOKENS = 4000;
const CHARS_PER_TOKEN = 3.5, SHORTEST_PART = 200, TURN_CHARS = 1200, EXCERPT_CHARS = 280, HISTORY_TURNS = 6;
const SYSTEM = `You are the writing assistant inside Draft, a notes app. You run on this computer and only see the notes given to you below.
Use only those notes for facts. When notes are numbered like [1], put the number of the note you used in square brackets after each fact, like [2].
Answer in plain sentences. There are no tools or functions to call.
If the notes do not contain the answer, say you could not find it in these notes instead of guessing.
Write in the same language as the notes. Be concise.`;
const CLOUD_SYSTEM = "You are Draft's writing assistant. Use only the supplied notes for factual claims. Cite numbered sources as [1]. If the notes do not contain the answer, say so. Write in the language of the notes and be concise.";
const turn = (role, text) => ({ role, text });
const named = (title) => `“${title || "Untitled"}”`;

/** For a document or selection the system turn also carries the text, so only the instructions are swapped. */
export const forCloud = (turns) => turns.map((t, i) => (i === 0 && t.role === "system" && t.text.startsWith(SYSTEM) ? turn("system", CLOUD_SYSTEM + t.text.slice(SYSTEM.length)) : t));

/** A long document is read in parts, for the actions that can combine notes from every part. */
export const readsInParts = (r) => r.scope === "document" && ["ask", "summarize", "explain", "outline"].includes(r.action) && r.text.length > PROMPT_TOKENS * CHARS_PER_TOKEN;

/** Text split at line ends into parts that each fit; nothing is dropped. */
export function splitText(text, tokens = PART_TOKENS) {
  const limit = Math.max(SHORTEST_PART, Math.floor(tokens * CHARS_PER_TOKEN)), out = [];
  let current = "";
  for (const line of text.split("\n")) {
    const pieces = line.match(new RegExp(`[^]{1,${limit}}`, "gu")) ?? [""];
    for (const piece of pieces) {
      if (current && current.length + piece.length + 1 > limit) { out.push(current); current = ""; }
      current += current ? `\n${piece}` : piece;
    }
  }
  return current.trim() ? [...out, current] : out;
}
export function partTurns(r, part, index, count) {
  const task = r.action === "ask" ? r.question : ACTIONS[r.action].title.toLowerCase();
  return [turn("system", `${SYSTEM}\n\nPart ${index + 1} of ${count} of ${named(r.title)}:\n<<<\n${part}\n>>>`),
    turn("user", `Write short notes on what this part says that matters for: ${task}. Keep names, dates and numbers exact. If nothing matters, answer “nothing relevant”.`)];
}

function spaceBody(retrieved, budget) {
  const sources = [], parts = [];
  let used = 0;
  for (const s of retrieved) {
    const entry = `[${sources.length + 1}] ${s.title || "Untitled"}: ${s.text}`;
    if (used + entry.length > budget) break;
    used += entry.length;
    parts.push(entry);
    sources.push({ ...s, n: sources.length + 1 });
  }
  return { sources, share: 1, body: parts.length ? `Notes from this Space:\n${parts.join("\n\n")}` : "(No matching notes were found in this Space.)" };
}
function textBody(r, budget) {
  const cut = r.text.slice(0, budget), lineEnd = cut.lastIndexOf("\n");
  const text = r.text.length <= budget ? r.text : lineEnd > budget / 2 ? cut.slice(0, lineEnd) : cut;
  const share = r.text.length <= budget ? 1 : budget / r.text.length, label = r.scope === "selection" ? "Selected text" : "Document";
  const name = named(r.title) + (share < 1 ? " (only the first part fits)" : "");
  return {
    share, sources: r.docId ? [{ n: 1, docId: r.docId, title: r.title, text: text.slice(0, EXCERPT_CHARS) }] : [],
    body: ACTIONS[r.action].edits ? `${label} from ${name}, between the markers:\n<<<\n${text}\n>>>` : `[1] ${label} ${name}:\n${text}`,
  };
}
function recentTurns(history, budget) {
  const kept = [];
  let used = 0;
  for (const t of [...history].reverse()) {
    const text = t.text.slice(0, TURN_CHARS);
    if (used + text.length > budget) break;
    used += text.length;
    kept.unshift(turn(t.role, text));
  }
  return kept;
}

/** The turns for the model, the numbered sources in them, and how much of the text fitted (1 = all).
 *  A document rides in the system turn, so a second question about it reuses what the engine has read. */
export function prepare(r, history = [], tokens = PROMPT_TOKENS) {
  const budget = Math.floor(tokens * CHARS_PER_TOKEN), asked = r.question.trim(), { instruction } = ACTIONS[r.action];
  const { body, sources, share } = r.scope === "space" ? spaceBody(r.retrieved, budget) : textBody(r, budget);
  const task = instruction ? instruction + (asked ? `\nAlso: ${asked}` : "") : asked || "What are the main points?";
  const kept = recentTurns(history, budget / 4);
  const turns = r.scope === "space" ? [turn("system", SYSTEM), ...kept, turn("user", `${body}\n\n${task}`)] : [turn("system", `${SYSTEM}\n\n${body}`), ...kept, turn("user", task)];
  return { turns, sources, share };
}

/* ---------- Answers ---------- */

/** Source numbers cited as `[2]`, `[1, 3]` or `[1][2]`, in order of first use, limited to real sources. */
export function cited(answer, count) {
  const numbers = [...answer.matchAll(/\[(\d+(?:\s*[,;]\s*\d+)*)\]/g)].flatMap((m) => m[1].split(/[,;]/).map(Number));
  return [...new Set(numbers)].filter((n) => n >= 1 && n <= count);
}

/** Separates a reasoning model's `<think>…</think>` from its answer while text streams in, even when a tag arrives in pieces. */
export class ThinkSplitter {
  thinking = ""; answer = ""; inThought = false;
  #buffer = ""; #started = false;
  feed(piece) {
    this.#buffer += piece;
    while (this.#buffer) {
      if (!this.#started) {
        const start = this.#buffer.trimStart();
        if (start.length < 7 && "<think>".startsWith(start)) return;
        this.#started = true;
        if (start.startsWith("<think>")) { this.inThought = true; this.#buffer = start.slice(7); continue; }
      }
      const tag = this.inThought ? "</think>" : "<think>", at = this.#buffer.indexOf(tag);
      if (at >= 0) {
        this.#append(this.#buffer.slice(0, at));
        this.#buffer = this.#buffer.slice(at + tag.length);
        this.inThought = !this.inThought;
        continue;
      }
      let keep = Math.min(tag.length - 1, this.#buffer.length);
      while (keep && !tag.startsWith(this.#buffer.slice(-keep))) keep--;
      this.#append(this.#buffer.slice(0, this.#buffer.length - keep));
      this.#buffer = this.#buffer.slice(this.#buffer.length - keep);
      return;
    }
  }
  /** A held partial tag is plain text after all. */
  finish() { this.#append(this.#buffer); this.#buffer = ""; return this; }
  #append(s) { if (this.inThought) this.thinking += s; else this.answer += this.answer ? s : s.trimStart(); }
}

/** The data lines of a server-sent event stream, one event at a time. */
export async function* serverEvents(chunks) {
  const decoder = new TextDecoder();
  let rest = "", data = [];
  for await (const chunk of chunks) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop();
    for (const raw of lines) {
      const line = raw.replace(/\r$/, "");
      if (line.startsWith("data:")) data.push(line.slice(5).trim());
      else if (!line && data.length) { yield data.join("\n"); data = []; }
    }
  }
  if (rest.startsWith("data:")) data.push(rest.slice(5).trim());
  if (data.length) yield data.join("\n");
}

/* ---------- Word differences ---------- */

const DIFF_CELLS = 4_000_000;
export function diffWords(a, b) {
  const x = a.match(/\s+|\S+/g) ?? [], y = b.match(/\s+|\S+/g) ?? [], out = [];
  const add = (kind, text) => { const last = out.at(-1); if (last?.kind === kind) last.text += text; else if (text) out.push({ kind, text }); };
  if (x.length * y.length > DIFF_CELLS) { add("del", a); add("add", b); return out; }
  const t = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  let i = 0, j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { add("same", x[i++]); j++; } else if (j < y.length && (i === x.length || t[i][j + 1] >= t[i + 1][j])) add("add", y[j++]); else add("del", x[i++]);
  }
  return out;
}
/** Share of words that differ; past about 40% before and after are easier to read than an inline diff. */
export function changedShare(parts) {
  const words = (kinds) => parts.filter((p) => kinds.includes(p.kind)).reduce((n, p) => n + (p.text.match(/\S+/g)?.length ?? 0), 0);
  const all = words(["same", "add", "del"]);
  return all ? words(["add", "del"]) / all : 0;
}

/* ---------- Saved conversations: assistant/<spaceId>.json, <spaceId>-openai.json ---------- */

export const emptyChat = (spaceId, provider) => ({ schemaVersion: 1, spaceId, provider, messages: [] });
export const chatFile = (spaceId, provider) => `${spaceId.replace(/[^\p{L}\p{N}_-]/gu, "")}${provider === "openai" ? "-openai" : ""}.json`;
export function readChat(raw, spaceId, provider) {
  const fits = isObject(raw) && raw.spaceId === spaceId && (raw.provider ?? "local") === provider && Array.isArray(raw.messages);
  if (!fits) return emptyChat(spaceId, provider);
  return { ...raw, provider, messages: raw.messages.filter((m) => isObject(m) && typeof m.id === "string" && typeof m.text === "string" && ["user", "assistant"].includes(m.role)) };
}
export const message = (role, text, more = {}) => ({ id: newId("m_"), role, text, createdAt: nowMs(), ...more });
/** The last turns, oldest first, as the model sees them. */
export const chatTurns = (chat) => chat.messages.filter((m) => !m.failed).slice(-HISTORY_TURNS).map((m) => turn(m.role, m.text));
