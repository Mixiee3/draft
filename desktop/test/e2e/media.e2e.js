// Text effects, presets, gradients, covers, pictures from the web and link previews.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { sleep } from "./driver.mjs";
import { app, choose, docNamed, newDoc, onDisk, saved, useApp, visible } from "./helpers.mjs";

const PHOTO = path.join(import.meta.dirname, "../../assets/icon.png"), photo = readFileSync(PHOTO);
const env = {}, asked = [];
let origin = "";
const server = createServer((req, res) => {
  asked.push({ url: req.url, agent: req.headers["user-agent"], cookie: req.headers.cookie });
  if (req.url.startsWith("/search")) { res.end(JSON.stringify({ results: [{ id: "1", url: `${origin}/full.png`, thumbnail: `${origin}/thumb.png`, title: "Lake", creator: "Ann", license: "by" }] })); return; }
  if (req.url === "/page") { res.setHeader("Content-Type", "text/html"); res.end('<title>x</title><meta property="og:title" content="A quiet page"><meta property="og:site_name" content="Quiet"><meta name="description" content="About lakes">'); return; }
  if (req.url.endsWith(".png")) { res.end(photo); return; }
  res.statusCode = 404; res.end();
});
before(async () => { await new Promise((ok) => server.listen(0, "127.0.0.1", ok)); origin = `http://127.0.0.1:${server.address().port}`; env.DRAFT_OPENVERSE_URL = `${origin}/search`; });
after(() => server.close());
useApp(env);

const shot = async (name) => { if (process.env.SHOTS) await app.screenshot(path.join(process.env.SHOTS, `media-${name}.png`)); };
const slide = (label, value) => app.run(`(() => { const i = document.querySelector('input[aria-label="${label}"]'); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
const pick = (label, value) => app.run(`(() => { const s = document.querySelector('select[aria-label="${label}"]'); s.value = "${value}"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
const paste = (text) => app.run(`(() => { const d = new DataTransfer(); d.setData("text/plain", ${JSON.stringify(text)}); document.querySelector(".ProseMirror").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`);
const first = (title) => docNamed(title).content.content[0];
const effect = () => first("Media").content[0].marks?.find((m) => m.type === "effect")?.attrs;
const look = () => docNamed("Media").appearance;
const turnOn = async (label) => { await app.press("ctrl+,"); await app.click(".rail .row", "Advanced"); await app.click(`[role=switch][aria-label="${label}"]`); await app.press("ctrl+w"); };

test("a text effect gets a preset, a colour and a strength, and a drag is one undo step", async () => {
  await newDoc("Media");
  await app.type("Bright words");
  await app.press("shift+Home");
  await app.click(".pill button[aria-label^='Format'], button[title^='Format']");
  await pick("Effect", "glow");
  await onDisk("the glow", () => effect().kind === "glow");
  await app.click(".tile.preset", "");
  await saved();
  const preset = effect();
  for (const v of ["0.2", "0.3", "0.9"]) await slide("Strength", v);
  await onDisk("the strength", () => effect().intensity === 0.9);
  await shot("effect");
  await app.press("ctrl+z");
  await onDisk("the preset again", () => JSON.stringify(effect()) === JSON.stringify(preset));
});

test("a gradient takes more colours and a spectrum its palette", async () => {
  await pick("Effect", "gradient");
  await app.click(".panel .link", "Add Color");
  await slide("Direction", "90");
  await onDisk("the gradient", () => effect().angle === 90 && effect().stops.split(",").length === 3);
  await shot("gradient");
  await pick("Effect", "spectrum");
  await app.click(".palettes .tile:nth-child(2)");
  await onDisk("the palette", () => effect().kind === "spectrum" && !!effect().palette);
  await shot("spectrum");
  await pick("Effect", "none");
  await onDisk("no effect", () => !effect());
});

test("a block preset sets decoration and colour together", async () => {
  await app.click(".tile.preset[aria-label*='block preset']");
  await onDisk("the decoration", () => !!first("Media").attrs.decoration);
});

test("a style change is undone in the document", async () => {
  const before = look();
  await app.press("ctrl+shift+s");
  await app.click(".style-row", "Backdrop");
  await app.click(".segmented button", "Gradient");
  await app.click(".gradient-row .swatch");
  await onDisk("the gradient", () => look().overrides.backdrop.kind === "gradient");
  await sleep(1100); // the same change within a second would be one step
  await app.click(".gradient-editor .tile", "Add Color");
  await onDisk("the third colour", () => look().overrides.backdrop.stops.length === 3);
  await shot("backdrop");
  await app.click(".ProseMirror > p");
  await app.press("ctrl+z");
  await onDisk("two colours", () => look().overrides.backdrop.kind === "gradient" && !(look().overrides.backdrop.stops?.length > 2));
  await app.press("ctrl+z");
  await onDisk("the look from before", () => JSON.stringify(look().overrides ?? {}) === JSON.stringify(before.overrides ?? {}));
  assert.ok(!JSON.stringify(docNamed("Media")).includes("_look"));
});

test("pictures from the web are searched only when turned on and agreed to", async () => {
  await app.click(".style-pop .segmented button, .panel .segmented button", "Image");
  assert.match(await visible(".panel, .style-pop"), /Off\. Turn on in Settings/);
  await turnOn("Search openly licensed images");
  if (!(await app.run("!!document.querySelector('.style-row')"))) await app.press("ctrl+shift+s");
  await app.click(".style-row", "Backdrop");
  await app.click(".segmented button", "Image");
  await app.click("input[aria-label='Search online images']");
  await app.type("lake");
  await app.press("Enter");
  await app.waitFor("the question", "document.querySelector('.dialog')?.textContent.includes('api.openverse.org')");
  assert.equal(asked.length, 0);
  await app.click(".dialog .button", "Search Openverse");
  await app.waitFor("the preview", "!!document.querySelector('.scenes.web img')");
  await shot("online");
  await app.click(".scenes.web button");
  await onDisk("the picture", () => look().overrides.backdrop.image.startsWith("asset:"));
  assert.match(asked[0].url, /q=lake/);
  assert.ok(asked.every((a) => !a.cookie && a.agent === "Draft (local-first notes app)"));
});

test("a cover is cropped with the keyboard and the ratio", async () => {
  await choose(PHOTO);
  await app.click("button[aria-label='Add cover image']");
  await onDisk("the cover", () => !!look().cover.assetId);
  await app.click(".style-row .button", "Crop…");
  await app.waitFor("the frame", "!!document.querySelector('.crop-frame')");
  await app.click(".crop .segmented button", "16:9");
  await app.press("Tab");
  await app.run("document.querySelector('.crop-stage').focus()");
  await app.press("ArrowUp");
  await shot("crop");
  await app.click(".crop .button.primary", "Apply");
  await onDisk("the crop", () => look().cover.ratio === "16:9" && look().cover.crop.w > 0.9);
  await shot("cover");
});

test("a pasted address becomes a card with the page's own title", async () => {
  await turnOn("Previews for pasted web links");
  await newDoc("Links");
  await paste(`${origin}/page`);
  await onDisk("the card", () => { const n = docNamed("Links").content.content.find((b) => b.type === "linkPreview"); return n.attrs.title === "A quiet page" && n.attrs.site === "Quiet" && n.attrs.summary === "About lakes"; });
  await shot("link");
  assert.deepEqual(app.problems, []);
});
