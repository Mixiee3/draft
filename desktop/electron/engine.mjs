// llama.cpp's server as a child process: it reads one local model, listens on this computer only and needs a key made for each start.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { serverEvents } from "../src/core/assistant.js";

const HOST = "127.0.0.1", CONTEXT = 8192, START_MS = 120_000, POLL_MS = 150, LOG_CHARS = 4_000, STOP_MS = 2_000, IDLE_SECONDS = 600;
const SAMPLING = { temperature: 0.1, top_k: 50, top_p: 1, min_p: 0, repeat_penalty: 1.1, repeat_last_n: 64, seed: 0x5eed };
/** Windows' code for "a library this program needs is not here". */
const DLL_NOT_FOUND = 0xC0000135;
const NO_RUNTIME = "Windows is missing Microsoft’s Visual C++ runtime. Install it from https://aka.ms/vs/17/release/vc_redist.x64.exe, then try again";
export const whyEnded = (code, signal) => (code === DLL_NOT_FOUND ? NO_RUNTIME : `it stopped (${signal ?? code})`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok, no) => { const s = createServer().once("error", no).listen(0, HOST, () => { const { port } = s.address(); s.close(() => ok(port)); }); });

/** $DRAFT_ENGINE, the one packed with Draft, or one the user installed. */
export function findEngine(folders) {
  const name = process.platform === "win32" ? "llama-server.exe" : "llama-server";
  const places = [process.env.DRAFT_ENGINE, ...[...folders, ...(process.env.PATH ?? "").split(path.delimiter)].filter(Boolean).map((d) => path.join(d, name))];
  return places.find((p) => p && existsSync(p)) ?? null;
}

export class Engine {
  #child = null; #file = null; #url = ""; #key = ""; #log = ""; #starting = null;
  constructor(binary) { this.binary = binary; }
  loaded(file) { return this.#child !== null && this.#starting === null && this.#file === file; }

  async load(file) {
    if (this.#file === file && this.#child) return this.#starting;
    this.stop();
    this.#starting = this.#start(file);
    try { await this.#starting; } catch (e) { this.stop(); throw e; } finally { this.#starting = null; }
  }

  async #start(file) {
    this.#file = file;
    this.#key = randomBytes(24).toString("hex");
    this.#log = "";
    const port = await freePort();
    const args = ["--model", file, "--host", HOST, "--port", String(port), "--ctx-size", String(CONTEXT), "--parallel", "1", "--reasoning-format", "none", "--offline", "--no-ui", "--sleep-idle-seconds", String(IDLE_SECONDS)];
    const child = spawn(this.binary, args, { env: { ...process.env, LLAMA_API_KEY: this.#key }, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    this.#child = child;
    this.#url = `http://${HOST}:${port}`;
    let ended = null;
    child.stderr.on("data", (d) => { this.#log = (this.#log + d).slice(-LOG_CHARS); });
    child.once("error", (e) => { ended = e.message; });
    child.once("exit", (code, signal) => { ended ??= whyEnded(code, signal); if (this.#child === child) { this.#child = null; this.#file = null; } });
    for (const end = Date.now() + START_MS; Date.now() < end; await sleep(POLL_MS)) {
      if (ended) { console.error("Assistant engine:", this.#log); throw new Error(`The model could not be loaded: ${ended}.`); }
      if (await fetch(`${this.#url}/health`).then((r) => r.ok, () => false)) return;
    }
    throw new Error("The model took too long to load.");
  }

  /** Streams the raw answer, reasoning included, and says why it ended. */
  async generate(turns, { maxTokens, signal, onPiece }) {
    const body = { messages: turns.map((t) => ({ role: t.role, content: t.text })), stream: true, max_tokens: maxTokens, cache_prompt: true, ...SAMPLING };
    const response = await fetch(`${this.#url}/v1/chat/completions`, { method: "POST", signal, body: JSON.stringify(body), headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.#key}` } });
    if (!response.ok) {
      const problem = await response.json().catch(() => null);
      throw new Error(/context/i.test(problem?.error?.type ?? problem?.error?.message ?? "") ? "This text is too long for the model. Choose a shorter part." : `The model answered with an error (${response.status}).`);
    }
    for await (const data of serverEvents(response.body)) {
      if (data === "[DONE]") return;
      const event = JSON.parse(data);
      if (event.error) throw new Error(`The model stopped: ${event.error.message ?? "unknown error"}`);
      const piece = event.choices?.[0]?.delta?.content;
      if (piece) onPiece(piece);
    }
    throw new Error("The model stopped before it finished.");
  }

  stop() {
    const child = this.#child;
    this.#child = null;
    this.#file = null;
    if (!child || child.exitCode !== null) return;
    child.kill();
    const timer = setTimeout(() => child.kill("SIGKILL"), STOP_MS);
    child.once("exit", () => clearTimeout(timer));
  }
}
