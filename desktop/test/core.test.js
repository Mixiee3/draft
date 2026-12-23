import { test } from "node:test";
import assert from "node:assert/strict";
import * as days from "../src/core/days.js";
import * as blocks from "../src/core/blocks.js";
import * as lib from "../src/core/library.js";
import { contrast, mix, readable, variation } from "../src/core/color.js";
import { effectCss } from "../src/core/effects.js";
import { buildExport, renderMarkdown, safeFileName } from "../src/core/markdown.js";
import { DEFAULT_SETTINGS, applySpaceSettings, emptyLibrary, normalizeSettings, spaceScoped } from "../src/core/model.js";
import { firstRun } from "../src/core/seed.js";
import { isEmptyQuery, parseQuery, search } from "../src/core/search.js";
import * as styles from "../src/core/styles.js";
import { defaultTagColor, findTags, TAG_PALETTE } from "../src/core/tags.js";
import { backlinks, blockHits, indexEntry, parseDraftURL, refreshIndex, tagCounts, tagged, allTasks, taskBucket } from "../src/core/vaultindex.js";

const NOW = "2026-11-11"; // a Wednesday
const RULES = DEFAULT_SETTINGS.tagRules;
const t = (text, ...marks) => ({ type: "text", text, ...(marks.length ? { marks } : {}) });
const p = (id, ...content) => ({ type: "paragraph", attrs: { id }, content });
const root = (...content) => ({ type: "doc", content });

test("natural dates", () => {
  const cases = {
    today: "2026-11-11", tom: "2026-11-12", yesterday: "2026-11-10", "next week": "2026-11-16", "next month": "2026-12-01", monday: "2026-11-16",
    wednesday: "2026-11-18", "this friday": "2026-11-13", "next friday": "2026-11-20", "in 3 days": "2026-11-14", "in 2 weeks": "2026-11-25",
    "nov 12": "2026-11-12", "12 november": "2026-11-12", "jan 5": "2027-01-05", "5 jan 2030": "2030-01-05", "2026-12-24": "2026-12-24",
    "tomorrow 3pm": "2026-11-12T15:00", "fri at 14:30": "2026-11-13T14:30", "12am": "2026-11-11T00:00",
  };
  for (const [q, want] of Object.entries(cases)) assert.equal(days.parseDate(q, NOW, 2), want, q);
  for (const bad of ["", "hello", "feb 31", "13pm", "25:00", "2026-02-30"]) assert.equal(days.parseDate(bad, NOW, 2), null, bad);
  assert.deepEqual(days.dateSuggestions("", NOW, 2), ["2026-11-11", "2026-11-12", "2026-11-16"]);
  assert.ok(days.dateSuggestions("nex", NOW, 2).includes("2026-11-16"));
});

test("day labels and the start-of-day hour", () => {
  assert.equal(days.dayLabel("2026-11-12", NOW), "Tomorrow");
  assert.equal(days.dayLabel("2026-11-15", NOW), "Sunday");
  assert.equal(days.dayLabel("2027-01-02", NOW), "2 Jan 2027");
  assert.equal(days.chipLabel("2026-11-09T14:30", NOW), "Mon 9 Nov 14:30");
  assert.equal(days.today(new Date(2026, 10, 11, 2), 4), "2026-11-10");
  assert.equal(days.addDays("2026-03-28", 2), "2026-03-30"); // across a clock change
  assert.equal(days.relativeTime(1000, 30_000), "just now");
  assert.equal(days.relativeTime(0, 3 * 60_000), "3 minutes ago");
});

test("tags ignore colours, numbers, custom words and mid-word #", () => {
  const names = (s, rules = RULES) => findTags(s, rules).map((x) => x.name);
  assert.deepEqual(names("#work and #práce/dům, #fff #a1b2c3 #12 a#b ##x"), ["work", "práce/dům"]);
  assert.deepEqual(names("#todo #keep", { ...RULES, custom: ["#TODO"] }), ["keep"]);
  assert.ok(TAG_PALETTE.includes(defaultTagColor("Work")));
  assert.equal(defaultTagColor("Work"), defaultTagColor("work"));
});

test("block ids: missing and duplicate ids are replaced, first use wins", () => {
  const out = blocks.ensureBlockIds(root(p("a", t("1")), p("a", t("2")), { type: "paragraph" }));
  const ids = out.content.map((n) => n.attrs.id);
  assert.equal(ids[0], "a");
  assert.equal(new Set(ids).size, 3);
  assert.notEqual(blocks.reId(out).content[0].attrs.id, "a");
});

test("counts, excerpt, outline and attachments", () => {
  const doc = root({ type: "heading", attrs: { id: "h", level: 2 }, content: [t("Plan it")] }, p("a", t("One  two"), { type: "hardBreak" }, t("three")),
    p("b", t("site", { type: "link", attrs: { href: "https://x.y" } })), { type: "image", attrs: { id: "i", assetId: "z", alt: "Cat" } }, { type: "pageCard", attrs: { id: "c", docId: "d2", title: "" } });
  assert.deepEqual(blocks.docStats(doc), { words: 6, chars: 24, blocks: 5 });
  assert.equal(blocks.excerptOf(doc, 8), "Plan it…");
  assert.deepEqual(blocks.outlineOf(doc).map((o) => o.text), ["Plan it", "Untitled page"]);
  assert.deepEqual(blocks.attachmentsOf(doc).map((a) => a.kind), ["link", "image"]);
});

test("tasks change without an editor", () => {
  const doc = root({ type: "taskList", content: [{ type: "taskItem", attrs: { id: "x", due: "2026-01-01" }, content: [p("y", t("Call "), t("Fri", { type: "date", attrs: { date: "2026-01-02" } }))] }] });
  assert.equal(blocks.tasksOf(blocks.setTaskChecked(doc, "x", true))[0].checked, true);
  assert.equal(blocks.setTaskChecked(doc, "nope", true), null);
  const due = blocks.setTaskDue(doc, "x", "2026-11-12", "Thu 12 Nov");
  assert.equal(blocks.tasksOf(due)[0].text, "Call Thu 12 Nov");
  assert.equal(due.content[0].content[0].attrs.due, undefined);
  assert.equal(blocks.tasksOf(blocks.setTaskDue(due, "x", null))[0].text, "Call");
});

test("index: links, tags, tasks and due dates", async () => {
  const doc = { updatedAt: 5, content: root(
    p("a", t("See "), t("Other #nottag", { type: "docLink", attrs: { docId: "d2", blockId: "q" } }), t(" #work")),
    p("b", t("x", { type: "link", attrs: { href: "draft://open?doc=d3&block=z" } })),
    { type: "taskList", content: [{ type: "taskItem", attrs: { id: "k", checked: false }, content: [p("k1", t("Pay"))] }] }) };
  const e = indexEntry(doc, { daily: "2026-11-11", rules: RULES });
  assert.deepEqual(e.links.map((l) => [l.doc, l.target]), [["d2", "q"], ["d3", "z"]]);
  assert.deepEqual(e.tags.map((x) => x.tag), ["work"]);
  assert.deepEqual(e.tasks, [{ block: "k", text: "Pay", checked: false, due: "2026-11-11" }]);
  assert.equal(taskBucket(e.tasks[0], NOW), "today");
  assert.equal(taskBucket({ checked: false }, NOW), "inbox");
  let loads = 0;
  const load = async () => { loads++; return doc; };
  const docs = { d1: { updatedAt: 5, dailyDate: "2026-11-11" } };
  const index = await refreshIndex(null, { docs, rules: RULES, load });
  await refreshIndex(index, { docs, rules: RULES, load });
  assert.equal(loads, 1);
  const live = new Set(["d1", "d2"]);
  assert.equal(backlinks(index, "d2", live)[0].source, "d1");
  assert.deepEqual(tagCounts(index, live), [{ tag: "work", count: 1 }]);
  assert.equal(tagged(index, "WORK", live).length, 1);
  assert.equal(allTasks(index, live).length, 1);
  assert.equal(blockHits(index, "páy", live)[0].block.id, "k");
  assert.equal(parseDraftURL("https://x"), null);
});

const meta = (id, title, body, extra = {}) => ({ id, title, searchText: `${title}\n${body}`, updatedAt: Date.parse("2026-11-05T12:00"), ...extra });

test("search: words, phrases, exclusions, accents, filters, regex", () => {
  const docs = [meta("a", "Bread", "Kvásek a mouka, flour and water"), meta("b", "Trip", "water the plants; bread twice, bread"), meta("c", "Old", "nothing", { updatedAt: Date.parse("2025-01-01T12:00") })];
  const index = { entries: { a: { tags: [{ tag: "food/baking" }], links: [] }, b: { tags: [], links: [{ doc: "a" }] } } };
  const ids = (q, o) => search(parseQuery(q, o), docs, { index }).map((h) => h.meta.id);
  assert.deepEqual(ids("bread"), ["a", "b"]);
  assert.deepEqual(ids("kvasek"), ["a"]);
  assert.deepEqual(ids('"and water"'), ["a"]);
  assert.deepEqual(ids("water -flour"), ["b"]);
  assert.deepEqual(ids("#food"), ["a"]);
  assert.deepEqual(ids("water -#food"), ["b"]);
  assert.deepEqual(ids("link:bread"), ["b"]);
  assert.deepEqual(ids("before:2026-01-01"), ["c"]);
  assert.deepEqual(ids("date:2026-11 in:title bread"), ["a"]);
  assert.deepEqual(ids("/pl[a-z]+s/"), ["b"]);
  assert.deepEqual(ids("w.ter", { regex: true }), ["a", "b"]);
  assert.throws(() => parseQuery("(", { regex: true }), /Invalid regular/);
  assert.ok(isEmptyQuery(parseQuery("  ")));
  const [hit] = search(parseQuery("plants"), docs);
  assert.equal(hit.snippet.slice(hit.match.from, hit.match.to), "plants");
});

test("trash and restore follow nesting; expired notes are found", () => {
  const { library, docs: [welcome, keys] } = firstRun(1000);
  const gone = lib.trashDoc(library, welcome.id, 5000);
  assert.equal(gone.docs[keys.id].deletedAt, 5000);
  assert.equal(lib.liveDocs(gone).length, 1);
  assert.equal(lib.docsInView(gone, { kind: "trash" }).length, 2);
  assert.deepEqual(lib.liveDocs(lib.restoreDoc(gone, welcome.id)).length, 3);
  assert.equal(lib.restoreDoc(gone, keys.id).docs[keys.id].parentDocId, undefined);
  assert.equal(lib.expiredTrash(gone, 5000 + 31 * 86_400_000).length, 2);
  assert.equal(library.docs[welcome.id].deletedAt, undefined); // the input is untouched
});

test("tabs always start with All Docs and never point at missing notes", () => {
  const { library, docs: [welcome] } = firstRun();
  const open = { ...library, tabs: [{ id: "t1", view: { kind: "doc", docId: welcome.id } }, { id: "t2", view: { kind: "doc", docId: "gone" } }], activeTabId: "t2" };
  const fixed = lib.repairTabs(open);
  assert.deepEqual(fixed.tabs.map((x) => x.view.kind), ["all", "doc"]);
  assert.equal(fixed.activeTabId, fixed.tabs[0].id);
});

test("removing a folder moves its notes to Unsorted and its subfolders up", () => {
  const { library, docs: [welcome] } = firstRun();
  const top = library.folders[0];
  const nested = { ...library, folders: [top, { id: "f2", name: "Sub", parentId: top.id, order: 0, createdAt: 0, spaceId: library.space.id }] };
  assert.deepEqual(lib.folderPath(nested, "f2").map((f) => f.id), [top.id, "f2"]);
  const out = lib.removeFolder(nested, top.id);
  assert.equal(out.docs[welcome.id].folderId, undefined);
  assert.equal(lib.childFolders(out)[0].id, "f2");
  assert.equal(lib.docsInView(out, { kind: "unsorted" }).length, 2);
  assert.equal(lib.docsInView(lib.moveDoc(out, welcome.id, "f2"), { kind: "folder", folderId: "f2" }).length, 1);
});

test("sorting and date groups", () => {
  const now = new Date(2026, 10, 11, 12);
  const at = (d) => new Date(2026, 10, 11 - d, 9).getTime();
  const docs = [{ title: "b10", updatedAt: at(0) }, { title: "b2", updatedAt: at(1) }, { title: "a", updatedAt: at(4) }, { title: "z", updatedAt: at(400) }];
  assert.deepEqual(lib.sortDocs(docs, { key: "name", dir: "asc" }).map((d) => d.title), ["a", "b2", "b10", "z"]);
  assert.deepEqual(lib.dateGroups(docs, "updatedAt", now).map((g) => g.title), ["Today", "Yesterday", "This Week", "2025"]);
  assert.equal(lib.dateGroups(docs, "name").length, 1);
});

test("settings: wrong types fall back, unknown fields stay, Space settings switch", () => {
  const s = normalizeSettings({ theme: 5, sidebarOrder: ["tags", "x", "tags"], future: 1, tagRules: { custom: ["a"] } });
  assert.equal(s.theme, "system");
  assert.deepEqual(s.sidebarOrder, ["tags", "starred", "folders"]);
  assert.equal(s.future, 1);
  assert.equal(s.tagRules.ignoreHex, true);
  assert.equal(applySpaceSettings(s, { theme: "dark" }).theme, "dark");
  assert.equal(spaceScoped(s).accent, "#5b6cf0");
  assert.equal(emptyLibrary().tabs[0].view.kind, "all");
});

test("styles resolve, darken Paper only for display, and edit gradient stops", () => {
  const paper = { styleId: "paper", overrides: {} };
  assert.equal(styles.styleForDisplay(paper, { dark: true }).pageColor, "#232325");
  assert.equal(styles.styleForDisplay({ ...paper, overrides: { pageColor: "#ffffff" } }, { dark: true }).pageColor, "#ffffff");
  assert.equal(styles.styleById("missing").id, "paper");
  assert.equal(styles.tintOf(styles.styleById("citrus").tokens), "#ffd36e");
  for (const s of styles.allStyles()) assert.ok(contrast(s.tokens.textColor, s.tokens.pageColor) >= 4.5, s.id);
  const g = { kind: "gradient", from: "#000000", to: "#ffffff" };
  assert.equal(styles.colorStops(styles.addStop(g))[1].at, 0.5);
  assert.equal(styles.removeStop(g, 0), g);
  assert.equal(styles.colorStops(styles.updateStop(g, 0, { color: "#111111" }))[0].color, "#111111");
  assert.ok(styles.stopContrast(styles.softened(g)) <= 4.5);
});

test("colour helpers and effects stay readable and safe", () => {
  assert.equal(mix("#000", "#fff", 0.5), "#808080");
  assert.ok(contrast(readable("#ffee88", "#ffffff"), "#ffffff") >= 4.5);
  assert.equal(variation("b_1", 2), variation("b_1", 2));
  const look = { accent: "#5b6cf0", text: "#111111", page: "#ffffff" };
  for (const kind of ["accent", "gradient", "glow", "shadow", "outline", "lift", "emboss", "spectrum", "unknown"]) assert.ok(effectCss({ kind }, look).length > 5);
  assert.ok(!effectCss({ kind: "glow", color: "red;}body{" }, look).includes("body"));
});

test("Markdown export", async () => {
  const doc = { id: "d1", title: "My *note*", appearance: { styleId: "paper" }, content: root(
    p("a", t("Hello "), t("bold", { type: "bold" }), t(" "), t("c*d", { type: "code" })),
    { type: "taskList", content: [{ type: "taskItem", attrs: { checked: true }, content: [p("x", t("Done")), { type: "bulletList", content: [{ type: "listItem", content: [p("y", t("sub"))] }] }] }] },
    { type: "callout", attrs: { icon: "🔥" }, content: [p("z", t("Hot"))] }, { type: "codeBlock", attrs: { language: "js" }, content: [t("a\nb")] },
    { type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content: [t("A")] }, { type: "tableCell" }] }] },
    { type: "pageCard", attrs: { docId: "d2", title: "Sub page" } }, { type: "image", attrs: { assetId: "pic.png", alt: "Cat" } }) };
  const md = renderMarkdown(doc).markdown;
  for (const part of ["# My \\*note\\*", "Hello **bold** `c*d`", "- [x] Done\n      - sub", "> 🔥 Hot", "```js\na\nb\n```", "| A |  |\n| --- | --- |", "**Sub page**", "![Cat](assets/pic.png)"]) assert.ok(md.includes(part), part);
  const library = { docs: { d1: { title: "Same", folderId: "f" }, d2: { title: "Same", folderId: "f" } }, folders: [{ id: "f", name: "A/B" }] };
  const out = await buildExport({ rootIds: ["d1"], library, groupByFolder: true, load: async (id) => ({ ...doc, id, content: id === "d1" ? doc.content : root() }) });
  assert.deepEqual(out.files.map((f) => f.path), ["A-B/Same.md", "A-B/Same 2.md", "draft-export.json"]);
  assert.ok(out.files[0].content.includes("[Sub page](../A-B/Same%202.md)"));
  assert.deepEqual(out.assets, ["pic.png"]);
  assert.equal(safeFileName("..a/b:c "), "a-b-c");
  assert.equal(safeFileName(""), "Untitled");
});

test("Markdown import: structure, inline marks and a round trip through export", async () => {
  const { importedDoc, markdownToBlocks, looksLikeMarkdown } = await import("../src/core/mdparse.js");
  const source = "# Trip\n\nPack **light**, see [map](https://x.y) and `code`.\n\n- one\n  - nested\n- two\n\n- [x] done\n- [ ] open\n\n> quoted\n\n```js\na  b\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n---\n\n3. three\n";
  const doc = importedDoc(source, "file");
  assert.equal(doc.title, "Trip");
  assert.deepEqual(doc.content.map((b) => b.type), ["paragraph", "bulletList", "taskList", "blockquote", "codeBlock", "table", "horizontalRule", "orderedList"]);
  assert.equal(doc.content[1].content[0].content[1].type, "bulletList");
  assert.deepEqual(doc.content[2].content.map((i) => i.attrs.checked), [true, false]);
  assert.equal(doc.content[7].attrs.start, 3);
  assert.equal(renderMarkdown({ title: doc.title, content: { content: doc.content } }).markdown.trim(), source.replace("| A | B |\n", "| A | B |\n").trim());
  assert.equal(markdownToBlocks("[x](javascript:alert(1))")[0].content[0].marks, undefined);
  assert.ok(looksLikeMarkdown("- a\n- b") && !looksLikeMarkdown("Just a\nsentence."));
});
