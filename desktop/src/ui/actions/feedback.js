// Toasts, menus and dialogs, callable from anywhere.
import { getState, setState } from "../store.js";

const TOAST_MS = 3200, TOAST_ACTION_MS = 6500;
let timer = null;

export function toast(text, action = null) {
  clearTimeout(timer);
  setState({ toast: { text, action } });
  timer = setTimeout(() => setState({ toast: null }), action ? TOAST_ACTION_MS : TOAST_MS);
}
export function hideToast() { clearTimeout(timer); setState({ toast: null }); }

/** `at` is a mouse event, a DOM element or a rect. Items: { label, icon, run, danger, checked, disabled, hint, items } or "-". */
export function openMenu(at, items) {
  at.preventDefault?.();
  at.stopPropagation?.();
  const el = at.getBoundingClientRect ? at : null, page = (el ?? at.currentTarget)?.ownerDocument ?? document;
  const r = el ? el.getBoundingClientRect() : at.clientX != null ? { left: at.clientX, right: at.clientX, top: at.clientY, bottom: at.clientY } : at;
  setState({ menu: { page, rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom }, items: items.filter(Boolean) } });
}
export const closeMenu = () => { if (getState().menu) setState({ menu: null }); };

const ask = (dialog) => new Promise((resolve) => setState({ dialog: { ...dialog, done: (value) => { setState({ dialog: null }); resolve(value); } } }));
export const confirm = (options) => ask({ kind: "confirm", ...options });
export const prompt = (options) => ask({ kind: "prompt", ...options });

/** Runs an action and shows its error instead of losing it. */
export async function attempt(what, run) {
  try { return await run(); } catch (e) {
    console.error(what, e);
    toast(`${what}: ${e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")}`);
    return null;
  }
}
