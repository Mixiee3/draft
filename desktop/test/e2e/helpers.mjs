// The app under test and what its vault holds on disk.
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { after, before } from "node:test";
import { launch, sleep } from "./driver.mjs";

export let app;
export const restart = async () => { app = await launch({ dir: app.dir }); };
export function useApp(extraEnv) {
  before(async () => { app = await launch({ extraEnv }); });
  after(async () => { app.kill(); await app.exited; rmSync(app.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
}

export const library = () => JSON.parse(readFileSync(path.join(app.vault, "library.json"), "utf8"));
export const docNamed = (title) => {
  const meta = Object.values(library().docs).find((m) => m.title === title && m.deletedAt == null);
  return meta && JSON.parse(readFileSync(path.join(app.vault, "docs", `${meta.id}.json`), "utf8"));
};
export const saved = () => app.waitFor("saving", "/Saved/.test(document.querySelector('.doc-head > div > span')?.textContent)").then(() => sleep(700));
export const kinds = (doc) => doc.content.content.map((n) => n.type);
export const text = (n) => n.text ?? (n.content ?? []).map(text).join("");
export const visible = (selector) => app.run(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`);
export const newDoc = async (title) => { await app.press("ctrl+n"); await app.waitFor("title", "document.activeElement?.className === 'doc-title' && !document.activeElement.value"); await app.type(`${title}\n`); };

/** Answers the next file dialogs with `file` instead of showing them. */
export const choose = (file) => app.main.run(`(() => { const { dialog } = require("electron"); dialog.showSaveDialog = async () => ({ canceled: false, filePath: ${JSON.stringify(file)} }); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [${JSON.stringify(file)}] }); })()`);
/** Waits until what is on disk satisfies `check`; a file that is being replaced counts as "not yet". */
export async function onDisk(what, check, ms = 5000) {
  for (const end = Date.now() + ms; ; await sleep(50)) {
    let ok = false;
    try { ok = check(); } catch { /* not written yet */ }
    if (ok) return;
    if (Date.now() > end) throw new Error(`Not on disk: ${what}`);
  }
}
