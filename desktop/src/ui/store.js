// The page's state: one immutable object, replaced on every change.
import { useLayoutEffect, useState } from "preact/hooks";

let state = {
  ready: false, error: null, startup: null, crash: null, safeMode: false, readOnly: null, vaultDir: "", platform: "linux", version: "", dark: false, window: { maximized: false, focused: true, fullScreen: false },
  library: null, index: { version: 2, rules: "", entries: {} }, docs: {}, save: {},
  search: "", searchRegex: false, panel: null, railPane: "toc", railOpen: false, railShowsFolders: false, menu: null, dialog: null, overlay: null, toast: null, focusBlock: null, focusMode: false,
  editorTick: 0, suggest: null, linkEditor: false, sync: { on: false }, agents: { waiting: 0, undo: null }, settingsPane: "appearance", spelling: null,
  assistant: { open: false, info: null, chat: null, streaming: null, scope: "document", draft: "", notice: null, problem: null, speaking: null }, tasksBucket: "today",
  recoveryTab: "check", checkNow: false, tour: null, lastSaveAt: null, update: { phase: null, found: null, progress: 0, problem: null, checkedAt: null },
};
const listeners = new Set();

export const getState = () => state;
export function setState(patch) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  for (const l of [...listeners]) l();
}

/** Re-renders when the selected value changes. */
export function useStore(selector) {
  const [, redraw] = useState(0);
  const value = selector(state);
  useLayoutEffect(() => {
    let last = value;
    const check = () => { const next = selector(state); if (!Object.is(next, last)) { last = next; redraw((n) => n + 1); } };
    listeners.add(check);
    check();
    return () => listeners.delete(check);
  });
  return value;
}
export const useSettings = () => useStore((s) => s.library.settings);
