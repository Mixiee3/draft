// Saved styles: duplicate, rename, pin and delete, as in the Mac app's gallery (StyleStudio.swift).
import { newId, nowMs } from "../../core/ids.js";
import { styleById } from "../../core/styles.js";
import { getState } from "../store.js";
import { attempt, confirm, prompt, toast } from "./feedback.js";
import { changeDoc, ensureDoc, setLibrary, setSettings } from "./save.js";

const patchStyle = (id, patch) => setLibrary((l) => ({ ...l, userStyles: l.userStyles.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
const withoutPin = ({ pinned: _pinned, ...style }) => style;

export function duplicate(s) {
  const copy = { id: newId("u_"), name: `${s.name} copy`, base: s.base ?? s.id, tokens: s.tokens, createdAt: nowMs() };
  setLibrary((l) => ({ ...l, userStyles: [...l.userStyles, copy] }));
  toast(`Saved style “${copy.name}”`);
  return copy.id;
}
export async function rename(s) {
  const name = (await prompt({ title: "Rename Style", value: s.name, placeholder: "Style name", action: "Rename" }))?.trim();
  if (name) patchStyle(s.id, { name });
}
export const togglePin = (s) => (s.pinned ? setLibrary((l) => ({ ...l, userStyles: l.userStyles.map((x) => (x.id === s.id ? withoutPin(x) : x)) })) : patchStyle(s.id, { pinned: true }));

/** Documents that use the style go back to the one it was made from; their content is not touched. */
async function remove(s) {
  const { library } = getState(), base = styleById(s.base), users = Object.values(library.docs).filter((m) => m.styleId === s.id);
  if (!(await confirm({ title: `Delete the style “${s.name}”?`, text: users.length ? `${users.length} document${users.length === 1 ? "" : "s"} will use ${base.name} instead.` : "No document uses it.", action: "Delete", danger: true }))) return;
  await attempt("Could not delete the style", async () => {
    for (const { id } of users) {
      const doc = await ensureDoc(id);
      if (doc) changeDoc(id, { appearance: { ...doc.appearance, styleId: base.id } });
    }
    if (getState().library.settings.defaultStyleId === s.id) setSettings({ defaultStyleId: base.id });
    setLibrary((l) => ({ ...l, userStyles: l.userStyles.filter((x) => x.id !== s.id) }));
  });
}

export const styleMenu = (s, own, made = () => {}) => [
  { label: "Use for New Documents", icon: "check", run: () => { setSettings({ defaultStyleId: s.id }); toast(`New documents use “${s.name}”`); } },
  { label: "Duplicate", icon: "copy", run: () => made(duplicate(s)) },
  ...(own ? [{ label: s.pinned ? "Unpin" : "Pin to Top", icon: "top", run: () => togglePin(s) }, { label: "Rename…", icon: "pencil", run: () => rename(s) }, "-", { label: "Delete Style…", icon: "trash", danger: true, run: () => remove(s) }] : []),
];
