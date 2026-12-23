// The optional OpenAI provider: the user's own key and the Responses API.
import { safeStorage } from "electron";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { serverEvents } from "../src/core/assistant.js";

const ENDPOINT = "https://api.openai.com/v1/responses", MAX_TOKENS = 2048, MAX_KEY = 500;
const PROBLEMS = { 401: "The OpenAI API key was rejected. Check it in Settings › Assistant.", 403: "This API key cannot use the selected model.", 429: "The OpenAI API rate or usage limit was reached. Try again later." };

/** Kept encrypted by the system's keyring. Without a keyring it is only remembered until Draft quits, never written as plain text. */
export class KeyStore {
  #session = null;
  constructor(file) { this.file = file; }
  get safe() { return safeStorage.isEncryptionAvailable() && (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text"); }
  load() {
    if (this.#session) return this.#session;
    if (!this.safe) return null;
    try { return safeStorage.decryptString(readFileSync(this.file)); } catch (e) { if (e.code !== "ENOENT") console.error("Could not read the OpenAI key:", e.message); return null; }
  }
  save(key) {
    if (typeof key !== "string" || !key.trim() || key.length > MAX_KEY || /\s/.test(key.trim())) throw new Error("This does not look like an API key.");
    this.#session = key.trim();
    if (this.safe) writeFileSync(this.file, safeStorage.encryptString(this.#session), { mode: 0o600 });
    return this.safe;
  }
  remove() { this.#session = null; rmSync(this.file, { force: true }); }
}

export async function askOpenAI(turns, { model, key, signal, onPiece }) {
  const body = {
    model, instructions: turns.filter((t) => t.role === "system").map((t) => t.text).join("\n\n"),
    input: turns.filter((t) => t.role !== "system").map((t) => ({ role: t.role, content: t.text })), stream: true, store: false, max_output_tokens: MAX_TOKENS,
  };
  const response = await fetch(ENDPOINT, { method: "POST", signal, body: JSON.stringify(body), headers: { "Content-Type": "application/json", Accept: "text/event-stream", Authorization: `Bearer ${key}` } });
  if (!response.ok) throw new Error(PROBLEMS[response.status] ?? `OpenAI returned HTTP ${response.status}. Try again later.`);
  for await (const data of serverEvents(response.body)) {
    if (data === "[DONE]") continue;
    const event = JSON.parse(data);
    if (event.type === "response.output_text.delta" && event.delta) onPiece(event.delta);
    if (event.type === "response.completed" || event.type === "response.incomplete") return;
    if (event.type === "response.failed" || event.type === "error") throw new Error(`OpenAI could not finish the answer: ${event.response?.error?.message ?? event.error?.message ?? event.message ?? "unknown error"}`);
  }
  throw new Error("The OpenAI response could not be read.");
}
