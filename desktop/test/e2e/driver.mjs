// Starts Draft (or the packaged app in $ELECTRON) on a throwaway vault and drives it over the DevTools protocol.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MODIFIER = { alt: 1, ctrl: 2, shift: 8 };
// Windows stops drawing a window that another one covers, and the tests open several at once.
const ALWAYS_DRAW = ["--disable-features=CalculateNativeWinOcclusion", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"];
const VK = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, End: 35, Home: 36, F1: 112, F3: 114, F10: 121 };
const CODE = { "[": "BracketLeft", "]": "BracketRight", "\\": "Backslash", ",": "Comma" };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(what, get, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await Promise.resolve().then(get).catch(() => null);
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await sleep(60);
  }
}

const freePort = () => new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

async function connect(url, problems = []) {
  const ws = new WebSocket(url), waiting = new Map();
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let n = 0;
  ws.onclose = () => { for (const [, no] of waiting.values()) no(new Error("The window closed")); waiting.clear(); };
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const [ok, no] = waiting.get(m.id); waiting.delete(m.id); if (m.error) no(new Error(m.error.message)); else ok(m.result); }
    if (m.method === "Runtime.exceptionThrown") problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") problems.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
  };
  const send = (method, params = {}) => new Promise((ok, no) => { const id = ++n; waiting.set(id, [ok, no]); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true, includeCommandLineAPI: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await send("Runtime.enable");
  return { send, run, close: () => ws.close() };
}

export async function launch({ dir = mkdtempSync(path.join(os.tmpdir(), "draft-e2e-")), extraEnv = {}, program = process.env.ELECTRON, args = [], ready = ".window", language = "en-US" } = {}) {
  const port = await freePort(), inspect = await freePort();
  const env = { ...process.env, DRAFT_DATA_DIR: path.join(dir, "vault"), DRAFT_PROFILE_DIR: path.join(dir, "profile"), DRAFT_MODELS_DIR: path.join(dir, "models"), DRAFT_NO_WELCOME: "1", LANGUAGE: language, ...extraEnv };
  const app = spawn(program ?? "electron43", [...(program ? [] : [ROOT]), ...args, "--ozone-platform=headless", `--lang=${language}`, ...ALWAYS_DRAW, `--inspect=${inspect}`, `--remote-debugging-port=${port}`], { env, stdio: "ignore" });
  const exited = new Promise((ok) => app.once("exit", ok));
  const target = (p, type) => until(`debugger on ${p}`, async () => (await (await fetch(`http://127.0.0.1:${p}/json`)).json()).find((t) => t.type === type), 12_000);
  const problems = [];
  const main = await connect((await target(inspect, "node")).webSocketDebuggerUrl);
  const page = await connect((await target(port, "page")).webSocketDebuggerUrl, problems);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
  await until("the first screen", () => page.run(`!!document.querySelector(${JSON.stringify(ready)})`));

  const press = async (combo) => {
    const parts = combo.split("+"), name = parts.pop(), modifiers = parts.reduce((a, m) => a | MODIFIER[m], 0);
    const letter = /^[a-z]$/.test(name), k = letter && modifiers & 8 ? name.toUpperCase() : name;
    const event = { key: k, modifiers, code: CODE[name] ?? (letter ? `Key${name.toUpperCase()}` : /^\d$/.test(name) ? `Digit${name}` : name), windowsVirtualKeyCode: VK[name] ?? (/^[a-z0-9]$/.test(name) ? name.toUpperCase().charCodeAt(0) : 0) };
    const text = name === "Enter" ? "\r" : name.length === 1 && !(modifiers & 7) ? k : undefined;
    await page.send("Input.dispatchKeyEvent", { ...event, type: text ? "keyDown" : "rawKeyDown", text });
    await page.send("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
    await sleep(30);
  };
  const type = async (text) => {
    for (const c of text) {
      if (c === "\n") { await press("Enter"); continue; }
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: c, text: c });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: c });
    }
    await sleep(60);
  };
  const pointer = (type_, x, y, more = {}) => page.send("Input.dispatchMouseEvent", { type: type_, x, y, button: "left", clickCount: 1, ...more });
  /** Clicks the first element that matches `selector` and starts with `text`. */
  const click = async (selector, text = "", more = {}) => {
    const find = () => page.run(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.textContent.trim().startsWith(${JSON.stringify(text)})); if (!e) return null; e.scrollIntoViewIfNeeded(); const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
    // Something that still slides into place would be missed.
    let last = null;
    const spot = await until(`${selector} ${text}`, async () => { const now = await find(), still = now && last && now.every((v, i) => v === last[i]); last = now; return still ? now : null; }, 5000);
    await pointer("mouseMoved", ...spot, { button: "none" });
    for (let clickCount = 1; clickCount <= (more.clickCount ?? 1); clickCount++) for (const t of ["mousePressed", "mouseReleased"]) await pointer(t, ...spot, { ...more, clickCount });
    await sleep(120);
  };
  return {
    dir, vault: env.DRAFT_DATA_DIR, problems, main, exited, press, type, click, pointer, run: page.run, send: page.send,
    waitFor: (what, expression, ms) => until(what, () => page.run(expression), ms),
    screenshot: async (file) => writeFileSync(file, Buffer.from((await page.send("Page.captureScreenshot", { format: "png" })).data, "base64")),
    quit: async () => { page.run("window.draft.windowAction('close')").catch(() => {}); main.close(); await Promise.race([exited, sleep(6000).then(() => { app.kill("SIGKILL"); throw new Error("Draft did not quit by itself"); })]); },
    kill: () => app.kill("SIGKILL"),
  };
}
