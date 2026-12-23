// Troubleshooting: the local log, what a crash left, Safe Mode, problem reports and draft:// links.
import { app, dialog, screen, shell } from "electron";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { report } from "../src/core/diagnostics.js";
import { DraftLog } from "../src/core/log.js";
import { Session } from "../src/core/session.js";
import { parseDraftURL } from "../src/core/vaultindex.js";
import { stampOf } from "../src/core/vaultrepair.js";
import { t } from "./texts.mjs";

const SAFE_FLAG = "--safe-mode", LOG_LINES = 120, MAX_TEXT = 200_000;
export const SAFE_REASON = "Safe Mode: Draft opened your notes read-only. Nothing is written until you quit and open Draft normally.";
export const safeModeAsked = () => process.env.DRAFT_SAFE_MODE === "1" || process.argv.includes(SAFE_FLAG);
/** The first draft:// link among a program's arguments that names a document. */
export const linkIn = (argv) => argv.map(parseDraftURL).find(Boolean) ?? null;

const isCounts = (v) => v !== null && typeof v === "object" && Object.values(v).every((x) => ["string", "number"].includes(typeof x));
const system = () => `${os.type()} ${os.release()}, ${os.arch()}, ${process.platform === "linux" ? process.env.XDG_CURRENT_DESKTOP || "unknown desktop" : os.version()}`;
const displays = () => screen.getAllDisplays().map(({ size, scaleFactor }) => `${size.width}×${size.height} @${scaleFactor}x`);

export function createSupport({ window, version, safeMode }) {
  const dir = app.getPath("userData"), log = new DraftLog(path.join(dir, "logs")), session = new Session(dir, version());
  const crash = session.begin();
  let told = false, screenshot = null;
  if (crash) log.write("the previous session ended unexpectedly");
  log.write(`launch ${version()} on ${process.platform}${safeMode ? " safe-mode" : ""}`);
  return {
    log,
    /** What the last session left behind; told once, also when the page loads again. */
    takeCrash: () => { const first = !told; told = true; return first ? crash : null; },
    saved: () => session.saved(),
    end: () => { session.end(); log.write("quit normally"); },
    calls: {
      restartSafe: () => { app.relaunch({ args: [...process.argv.slice(1).filter((a) => a !== SAFE_FLAG && !a.startsWith("draft://")), SAFE_FLAG] }); window().close(); },
      showLog: () => shell.showItemInFolder(log.file),
      /** The report's text for the preview. The page gives counts and switches; titles are only used to remove them. */
      reportText: ({ description, includeLog, counts, switches, titles }) => {
        if (typeof description !== "string" || description.length > MAX_TEXT || !isCounts(counts) || !isCounts(switches) || !Array.isArray(titles) || titles.some((t) => typeof t !== "string")) throw new Error("Invalid argument");
        const facts = { app: `Version ${version()}, Electron ${process.versions.electron}`, system: system(), displays: displays(), log: log.tail(LOG_LINES) };
        return report({ ...facts, description, counts, switches, includeLog: includeLog === true }, { titles, home: os.homedir() });
      },
      /** Taken before the report's own window covers the page. */
      reportScreenshot: async () => { screenshot = (await window().webContents.capturePage()).toPNG(); },
      saveReport: async (text, withScreenshot) => {
        if (typeof text !== "string" || text.length > 2 * MAX_TEXT) throw new Error("Invalid argument");
        const { canceled, filePaths: [parent] } = await dialog.showOpenDialog(window(), { title: t("Save the report in"), buttonLabel: t("Save Here"), defaultPath: app.getPath("desktop"), properties: ["openDirectory", "createDirectory"] });
        if (canceled || !parent) return null;
        const target = path.join(parent, `Draft Problem Report ${stampOf(Date.now())}`);
        await fs.mkdir(target);
        await fs.writeFile(path.join(target, "report.md"), text);
        if (withScreenshot === true && screenshot) await fs.writeFile(path.join(target, "screenshot.png"), screenshot);
        log.write("problem report saved");
        return target;
      },
      showReport: (target) => { if (typeof target !== "string" || !/^Draft Problem Report /.test(path.basename(target))) throw new Error("Invalid argument"); shell.showItemInFolder(path.join(target, "report.md")); },
    },
  };
}
