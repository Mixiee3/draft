// The Assistant in a window of its own. It runs in this page's code, so both windows show the same state.
import { useEffect, useLayoutEffect } from "preact/hooks";
import { toggleAssistant } from "./actions/assistant.js";
import { closeMenu, toast } from "./actions/feedback.js";
import { setSettings } from "./actions/save.js";
import { Assistant } from "./assistant.jsx";
import { MenuIn, Toast } from "./menu.jsx";
import { openOwnWindow } from "./ownwindow.js";
import { shortcutOf } from "./shortcuts.js";
import { getState, useStore } from "./store.js";
import { applyTheme } from "./theme.js";
import { cx } from "./widgets.jsx";

const CLOSES = new Set(["ctrl+j", "ctrl+w"]);

function Content({ page }) {
  const dark = useStore((s) => s.dark), { accent, reduceMotion } = useStore((s) => s.library.settings), menu = useStore((s) => s.menu), shown = useStore((s) => s.toast);
  useLayoutEffect(() => applyTheme({ dark, accent }, page.documentElement), [dark, accent]);
  return <div className={cx("window", "assistant-window", reduceMotion && "still")}><Assistant floating /><MenuIn menu={menu} page={page} /><Toast toast={shown} /></div>;
}
function keys(e) {
  if (e.key === "Escape" && getState().menu) { closeMenu(); e.preventDefault(); return; }
  if (CLOSES.has(shortcutOf(e))) { e.preventDefault(); toggleAssistant(); }
}

export function AssistantWindow() {
  const asks = useStore((s) => !!(s.overlay || s.dialog));
  useEffect(() => {
    const own = openOwnWindow({ name: "draft-assistant", title: "Assistant", content: (page) => <Content page={page} />, closed: () => { if (getState().assistant.open) toggleAssistant(); } });
    if (!own) { setSettings({ assistantPinned: true }); toast("The Assistant's window could not be opened, so it stays beside the page."); return undefined; }
    own.window.addEventListener("keydown", keys);
    return own.close;
  }, []);
  // What it asks is shown over the notes.
  useEffect(() => { if (asks) window.focus(); }, [asks]);
  return null;
}
