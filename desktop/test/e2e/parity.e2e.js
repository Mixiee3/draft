// What came over from the Mac app: Present, shortcuts sheet, table moves, image bar, imports, recovery, reminders, updates.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { sleep } from "./driver.mjs";
import { app, choose, docNamed, kinds, library, newDoc, onDisk, saved, text, useApp, visible } from "./helpers.mjs";

const PAGE = "https://github.com/Mixiee3/draft/releases/tag/";
const server = createServer((_req, res) => res.end(JSON.stringify(["linux-v9.1.0", "windows-v9.1.0"].map((tag_name) => ({ tag_name, html_url: PAGE + tag_name })))));
const env = {};
before(async () => { await new Promise((ok) => server.listen(0, "127.0.0.1", ok)); env.DRAFT_RELEASES_URL = `http://127.0.0.1:${server.address().port}/`; });
after(() => server.close());
useApp(env);

const shot = (name) => process.env.SHOTS && app.screenshot(path.join(process.env.SHOTS, `${name}.png`));
const settings = async (pane) => { await app.press("ctrl+,"); await app.click(".rail .row", pane); };
const file = (name, content) => { const dir = path.join(app.dir, "in"); mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, name), content); return path.join(dir, name); };

test("Present shows one slide for each heading and Esc ends it", async () => {
  await newDoc("Talk");
  await app.type("hello\n# First\nsome text\n## Second\nmore");
  await app.press("ctrl+alt+p");
  await app.waitFor("the presentation", "document.querySelector('.present h1')?.textContent === 'Talk'");
  await app.press("ArrowRight");
  assert.equal(await visible(".present h1"), "First");
  assert.equal(await visible(".present small"), "2 / 3");
  await shot("present");
  await app.press("ArrowRight"); await app.press("ArrowRight");
  assert.equal(await visible(".present h1"), "Second", "the last slide stays");
  await app.press("ArrowLeft");
  assert.equal(await visible(".present h1"), "First");
  await app.press("Escape");
  await app.waitFor("the end", "!document.querySelector('.present')");
});

test("the shortcuts sheet can be searched", async () => {
  await app.press("ctrl+/");
  await app.waitFor("the sheet", "document.querySelectorAll('.shortcut').length > 30");
  await app.type("bold");
  assert.match(await visible(".shortcuts .quick-list"), /Bold.*Ctrl\+B/);
  assert.ok(await app.run("document.querySelectorAll('.shortcut').length") < 4);
  await shot("shortcuts");
  await app.press("Escape");
  await app.waitFor("it closed", "!document.querySelector('.shortcuts')");
});

test("table rows and columns move with the keyboard and the menu", async () => {
  await newDoc("Grid");
  await app.type("/table");
  await app.waitFor("the menu", "!!document.querySelector('.suggest')");
  await app.press("Enter");
  for (const cell of ["a", "b", "c", "d"]) { await app.type(cell); await app.press("Tab"); }
  const rows = () => app.run("[...document.querySelectorAll('.ProseMirror tr')].map((r) => [...r.children].map((c) => c.textContent).join('|'))");
  assert.deepEqual((await rows()).slice(0, 2), ["a|b|c", "d||"]);
  await app.press("ctrl+alt+shift+ArrowDown");
  assert.deepEqual(await rows(), ["a|b|c", "||", "d||"]);
  await app.click(".table-bar button[aria-label='More table actions']");
  await app.click(".menu button", "Move Column Left");
  assert.deepEqual(await rows(), ["b|a|c", "||", "|d|"]);
  await saved();
});

test("a picture gets a size, a caption and a description", async () => {
  await newDoc("Picture");
  await app.run("(() => { const c = document.createElement('canvas'); c.width = 400; c.height = 200; c.getContext('2d').fillRect(0, 0, 400, 200); return new Promise((ok) => c.toBlob((b) => { const d = new DataTransfer(); d.items.add(new File([b], 'a.png', { type: 'image/png' })); document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); ok(); })); })()");
  await app.click(".ProseMirror .d-image img");
  await app.waitFor("the bar", "!!document.querySelector('.image-bar')");
  await app.click(".image-bar button", "M");
  await app.click(".image-bar input[aria-label='Caption']");
  await app.type("A black box\n");
  await app.click(".image-bar input[aria-label^='Description']");
  await app.press("ctrl+a");
  await app.type("Black rectangle\n");
  await shot("image-bar");
  assert.equal(await app.run("document.querySelector('.image-bar button.on')?.textContent"), "M");
  await onDisk("the picture's options", () => { const { width, caption, alt } = docNamed("Picture").content.content.find((n) => n.type === "image").attrs; return width === 0.5 && caption === "A black box" && alt === "Black rectangle"; });
});

const importFile = async (f) => { await choose(f); await app.press("ctrl+shift+i"); await app.waitFor("the preview", "!!document.querySelector('.import')"); };

test("web pages and outlines are imported; a note that exists is not chosen", async () => {
  await importFile(file("page.html", "<html><head><title>Tab</title><script>alert(1)</script></head><body><h1>From the web</h1><p>Some <b>bold</b> text</p><ul><li>one</li></ul></body></html>"));
  await app.click(".import .button.primary", "Import 1");
  await onDisk("the web page", () => kinds(docNamed("From the web")).join() === "paragraph,bulletList");
  assert.doesNotMatch(text(docNamed("From the web").content), /alert/);
  await importFile(file("list.opml", '<?xml version="1.0"?><opml version="2.0"><head><title>Plan</title></head><body><outline text="A &amp; B"><outline text="inside"/></outline></body></opml>'));
  await app.click(".import .button.primary", "Import 1");
  await onDisk("the outline", () => text(docNamed("Plan").content) === "A & Binside");
  await importFile(path.join(app.dir, "in", "list.opml"));
  assert.match(await visible(".import"), /Same title exists/);
  assert.equal(await app.run("document.querySelector('.import .button.primary').disabled"), true);
  await shot("import");
  await app.press("Escape");
});

test("a Draft export comes in with its folders, nesting and links", async () => {
  const known = docNamed("Plan"), para = (t, marks) => ({ type: "paragraph", content: [{ type: "text", text: t, ...(marks ? { marks } : {}) }] });
  const doc = (id, title, ...content) => ({ ...known, id, title, content: { type: "doc", content } });
  const root = { format: "draft-export", formatVersion: 1, docs: [doc(known.id, "Parent", para("to child", [{ type: "docLink", attrs: { docId: "d_child" } }]), { type: "pageCard", attrs: { docId: "d_child" } }), doc("d_child", "Child", para("back", [{ type: "docLink", attrs: { docId: known.id } }]))],
    metas: [{ id: known.id, title: "Parent", folderId: "f_in", starred: true }, { id: "d_child", title: "Child", parentDocId: known.id }], folders: [{ id: "f_in", name: "Imported", order: 0, createdAt: 1 }], styles: [] };
  await importFile(file("draft-export.json", JSON.stringify(root)));
  await app.click(".import .button.primary", "Import 2");
  await onDisk("both notes", () => docNamed("Parent") && docNamed("Child"));
  await sleep(700);
  const parent = docNamed("Parent"), lib = library();
  assert.notEqual(parent.id, known.id);
  assert.equal(docNamed("Plan").id, known.id);
  assert.deepEqual([lib.docs.d_child.parentDocId, lib.docs[parent.id].starred, lib.folders.find((f) => f.id === lib.docs[parent.id].folderId)?.name], [parent.id, true, "Imported"]);
  assert.equal(docNamed("Child").content.content[0].content[0].marks[0].attrs.docId, parent.id);
});

test("Vault Check finds damage, repairs it and the repair can be undone", async () => {
  const { id } = docNamed("Plan"), note = path.join(app.vault, "docs", `${id}.json`);
  await sleep(700);
  writeFileSync(note, "{ damaged");
  await settings("Recovery");
  await app.click(".button", "Check Vault");
  await app.waitFor("the finding", "/“Plan” is damaged/.test(document.querySelector('.issues')?.textContent)");
  await shot("recovery");
  await app.press("ctrl+,");
  await app.click(".rail .row", "Appearance");
  await app.click(".themes button", "Dark");
  await onDisk("the setting", () => library().settings.theme === "dark");
  assert.deepEqual(readdirSync(app.vault, { recursive: true }).filter((f) => f.includes("conflict")), [], "checking is not a change by another program");
  await settings("Recovery");
  await app.click(".button", "Check Vault");
  await app.click(".button.primary", "Review Repair");
  await app.waitFor("the plan", "/copies the files this touches/.test(document.querySelector('.plan')?.textContent)");
  await app.click(".plan .button.primary", "Repair");
  await app.waitFor("the page again", "/Repaired/.test(document.querySelector('.toast')?.textContent)", 9000);
  assert.equal(text(docNamed("Plan").content), "A & Binside");
  await app.click(".toast button", "Undo");
  await app.waitFor("the undo", "/from before the change/.test(document.querySelector('.toast')?.textContent)", 9000);
  assert.equal(readFileSync(note, "utf8"), "{ damaged");
  await settings("Recovery");
  await app.click(".button", "Check Vault");
  await app.click(".button.primary", "Review Repair");
  await app.waitFor("the plan", "/copies the files this touches/.test(document.querySelector('.plan')?.textContent)");
  await app.click(".plan .button.primary", "Repair");
  await app.waitFor("the second repair", "/Repaired/.test(document.querySelector('.toast')?.textContent)", 9000);
});

test("a backup archive is created and restored into a new folder", async () => {
  const out = path.join(app.dir, "out");
  mkdirSync(out);
  await settings("Data");
  await choose(out);
  await app.click(".button", "Create…");
  await app.waitFor("the backup", "/Backup saved/.test(document.querySelector('.toast')?.textContent)");
  const [zip] = readdirSync(out);
  assert.match(zip, /^Draft Backup .*\.zip$/);
  await app.main.run(`(() => { const paths = [${JSON.stringify(path.join(out, zip))}, ${JSON.stringify(out)}]; require("electron").dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths.shift()] }); })()`);
  await app.click(".option:last-child .button", "Choose…");
  await app.waitFor("the restore", "/^Restored \\d+ notes/.test(document.querySelector('.toast')?.textContent)");
  const copy = path.join(out, `${zip.slice(0, -4)} (restored)`);
  assert.deepEqual(readdirSync(path.join(copy, "docs")), readdirSync(path.join(app.vault, "docs")));
});

test("the update check names the newer version and opens its page", async () => {
  await app.main.run("(() => { const { shell } = require('electron'); globalThis.opened = []; shell.openExternal = async (u) => { globalThis.opened.push(u); }; })()");
  await settings("Updates");
  await app.click(".button", "Check for Updates");
  await app.waitFor("the answer", "/Draft 9\\.1\\.0 is available/.test(document.querySelector('.modal')?.textContent)");
  await app.click(".modal .button", "Open Download Page");
  assert.deepEqual(await app.main.run("globalThis.opened"), [`${PAGE}${process.platform === "win32" ? "windows" : "linux"}-v9.1.0`]);
});

test("a due task is announced once, and only when reminders are on", async () => {
  await app.main.run("(() => { const { ipcMain } = require('electron'); globalThis.shown = []; ipcMain.removeHandler('draft:notify'); ipcMain.handle('draft:notify', (_e, ...a) => { globalThis.shown.push(a); }); })()");
  await settings("Daily Notes");
  await app.click("button[role=switch][aria-label^='Remind me']");
  await onDisk("the setting", () => library().settings.reminders === true);
  await shot("reminders");
  await newDoc("Chores");
  const at = new Date(Date.now() - 60_000), two = (n) => String(n).padStart(2, "0");
  await app.type(`[] water the plants @${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`);
  await app.press("Enter");
  await saved();
  await app.run("localStorage.setItem('draft-reminders-until', String(Date.now() - 86400000 + 5000))");
  await app.run("dispatchEvent(new Event('focus'))");
  await app.waitFor("one reminder round", "Number(localStorage.getItem('draft-reminders-until')) > Date.now() - 60000");
  const hour = library().settings.reminderHour, shown = await app.main.run("globalThis.shown");
  assert.equal(shown.length, new Date().getHours() >= hour ? 1 : 0, "a task with only a date waits for the chosen hour");
  if (shown.length) assert.match(shown[0][0], /water the plants/);
  assert.deepEqual(app.problems, []);
});

test("a saved style is duplicated, renamed, pinned and deleted; its documents keep a look", async () => {
  await newDoc("Styled");
  await saved();
  const openGallery = async () => { await app.press("ctrl+shift+s"); await app.click(".tile", "All Styles"); await app.waitFor("the gallery", "!!document.querySelector('.gallery-modal')"); };
  const more = async (name, item) => { await app.click(`.style-cell button[aria-label='More for ${name}']`); await app.click(".menu button", item); };
  const mine = () => library().userStyles[0];
  await openGallery();
  const [first] = await app.run("[...document.querySelectorAll('.style-cell > button')].map((e) => e.ariaLabel)");
  await more(first, "Duplicate");
  await onDisk("the copy", () => mine().name === `${first} copy`);
  await more(`${first} copy`, "Rename");
  await app.waitFor("the question", "!!document.querySelector('.dialog input')");
  await app.press("ctrl+a");
  await app.type("Mine\n");
  await onDisk("the new name", () => mine().name === "Mine");
  await more("Mine", "Pin to Top");
  await onDisk("the pin", () => mine().pinned === true);
  await shot("styles");
  await app.click(".style-cell > button[aria-label='Mine']");
  await app.click(".style-preview .button.primary");
  await onDisk("the style in use", () => docNamed("Styled").appearance.styleId === mine().id);
  const { base } = mine();
  await app.click(".tile", "All Styles");
  await more("Mine", "Delete Style");
  await app.click(".dialog .button.primary", "Delete");
  await onDisk("the deletion", () => library().userStyles.length === 0 && docNamed("Styled").appearance.styleId === base);
  assert.deepEqual(app.problems, []);
});
