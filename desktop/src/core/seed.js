// First-run content: a folder, a welcome note with a nested page, and a calm note (Seed.swift).
import { applyDerived, ensureBlockIds } from "./blocks.js";
import { newId, nowMs } from "./ids.js";
import { emptyDoc, emptyLibrary } from "./model.js";

const text = (s, ...marks) => ({ type: "text", text: s, ...(marks.length ? { marks } : {}) });
const code = (s) => text(s, { type: "code" });
const p = (...c) => ({ type: "paragraph", content: c.map((x) => (typeof x === "string" ? text(x) : x)) });
const h = (level, s) => ({ type: "heading", attrs: { level }, content: [text(s)] });
const list = (type, items) => ({ type, content: items.map((c) => ({ type: "listItem", content: [p(...c)] })) });
const task = (checked, s) => ({ type: "taskItem", attrs: { checked }, content: [p(s)] });

const welcomeBlocks = (keysId) => [
  p("Draft is a quiet place to think. Start with a sentence and let structure appear when it helps. Everything you write stays on this computer as plain files you own."),
  h(2, "Start writing"),
  list("bulletList", [
    ["Press ", code("Ctrl+N"), " for a new document and just type."],
    ["Select any words to bring up the ", text("formatting bar", { type: "bold" }), ", including ", text("highlights", { type: "highlight", attrs: { color: "#fff3a3" } }), "."],
    ["Type ", code("/"), " on an empty line to insert blocks."],
  ]),
  h(2, "Make it yours"),
  p("Open the brush in the top-right corner to change the backdrop, paper, font and separators. Style never changes your content — only how it looks."),
  { type: "blockquote", content: [p("Keep the interface fast, the data portable, and the writer in control.")] },
  h(2, "A few things to try"),
  { type: "taskList", content: [task(true, "Open this document"), task(false, "Change the style to Ember or Meadow"), task(false, "Create a folder and move a document into it"), task(false, "Export a document as Markdown")] },
  { type: "horizontalRule" },
  h(3, "Shortcuts live in their own page"),
  { type: "pageCard", attrs: { docId: keysId, title: "Keyboard shortcuts", presentation: "card" } },
];

const shortcutBlocks = () => [
  h(2, "Everywhere"),
  list("bulletList", [[code("Ctrl+N"), " new document"], [code("Ctrl+O"), " quick open"], [code("Ctrl+W"), " close tab"], [code("Ctrl+\\"), " toggle sidebar"], [code("Ctrl+,"), " settings"]]),
  h(2, "While writing"),
  list("bulletList", [
    [code("Ctrl+B"), " bold, ", code("Ctrl+I"), " italic, ", code("Ctrl+U"), " underline, ", code("Ctrl+K"), " link"],
    [code("Ctrl+Shift+B"), " reapply the last color"],
    [code("Ctrl+Alt+1"), " title, ", code("Ctrl+Alt+2"), " subtitle, ", code("Ctrl+Alt+3"), " heading, ", code("Ctrl+Alt+0"), " body"],
    [code("Ctrl+F"), " find and replace in this page"],
  ]),
  h(2, "Markdown as you type"),
  list("orderedList", [
    [code("# "), " title, ", code("## "), " subtitle, ", code("### "), " heading"],
    [code("- "), " bullets, ", code("1. "), " numbers, ", code("[] "), " tasks"],
    [code("> "), " quote, ", code("```"), " code, ", code("---"), " separator"],
  ]),
];

const quietBlocks = () => [
  p("Three pages, longhand, first thing. No editing, no rereading — just moving the pen until the noise quiets down."),
  p("Today: the light through the kitchen window, a half-remembered dream about trains, and a list of things that can wait."),
];

export function firstRun(now = nowMs()) {
  const base = emptyLibrary();
  const folder = { id: newId("f_"), name: "Getting Started", color: "#5b6cf0", order: 0, createdAt: now, spaceId: base.space.id };
  const doc = (title, styleId, content, at, id = newId("d_")) => ({ ...emptyDoc({ id, title, styleId, at }), content: ensureBlockIds({ type: "doc", content }) });
  const keys = doc("Keyboard shortcuts", "paper", shortcutBlocks(), now - 1000);
  const welcome = doc("Welcome to Draft", "tidepool", welcomeBlocks(keys.id), now);
  const quiet = doc("Morning pages", "paper", quietBlocks(), now - 3 * 86_400_000);
  const meta = (d, extra) => applyDerived({ id: d.id, createdAt: d.createdAt, updatedAt: d.updatedAt, viewedAt: d.updatedAt, starred: false, spaceId: base.space.id, ...extra }, d);
  const metas = [meta(welcome, { folderId: folder.id }), meta(keys, { folderId: folder.id, parentDocId: welcome.id }), meta(quiet, {})];
  const library = { ...base, folders: [folder], expandedFolders: [folder.id], docs: Object.fromEntries(metas.map((m) => [m.id, m])) };
  return { library, docs: [welcome, keys, quiet] };
}
