// The Assistant's own window and a presentation on a second display. The page opens them with window.open, so they share its state.
import { app, screen } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const boundsFile = () => path.join(app.getPath("userData"), "assistant-window.json");

function savedBounds() {
  try {
    const b = JSON.parse(readFileSync(boundsFile(), "utf8"));
    return ["x", "y", "width", "height"].every((k) => Number.isFinite(b[k])) ? { x: b.x, y: b.y, width: b.width, height: b.height } : {};
  } catch { return {}; } // not moved yet
}
function saveBounds(win) {
  try { writeFileSync(boundsFile(), JSON.stringify(win.getNormalBounds())); } catch (e) { console.error("Could not save the Assistant window's size:", e.message); }
}
export function otherDisplay(win) {
  const { id } = screen.getDisplayMatching(win.getBounds());
  return screen.getAllDisplays().find((d) => d.id !== id) ?? null;
}

const OWN = {
  "draft-assistant": { options: (win) => ({ width: 400, height: 640, minWidth: 320, minHeight: 420, ...savedBounds(), parent: win, title: "Assistant" }), closing: saveBounds },
  "draft-present": { options: (win) => ({ ...otherDisplay(win)?.bounds, fullscreen: true, title: "Draft" }), closing: () => {} },
};

/** Lets the page open those windows and nothing else; `external` handles every other address. */
export function allowOwnWindows(win, { external, background }) {
  const known = ({ url, frameName }) => Object.hasOwn(OWN, frameName) && ["about:blank", ""].includes(url);
  win.webContents.setWindowOpenHandler((asked) => {
    if (!known(asked)) { external(asked.url); return { action: "deny" }; }
    return { action: "allow", overrideBrowserWindowOptions: { ...OWN[asked.frameName].options(win), frame: false, backgroundColor: background(), webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } } };
  });
  win.webContents.on("did-create-window", (child, { frameName }) => {
    child.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: "deny" }; });
    child.webContents.on("will-navigate", (e) => e.preventDefault());
    child.on("close", () => OWN[frameName]?.closing(child));
  });
}
