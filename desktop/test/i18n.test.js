// Czech and German: texts are found in the source, wrapped for translation, and all of them have one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readCatalog } from "../scripts/i18n/catalog.mjs";
import { wrapTexts } from "../scripts/i18n/extract.mjs";
import { missingTexts } from "../scripts/i18n/plugin.mjs";
import { makeTranslator } from "../src/core/translate.js";

const wrap = (code) => { const keys = []; return { out: wrapTexts(code, (key) => { keys.push(key); return true; }), keys }; };

test("texts are wrapped; names, comparisons, classes and patterns are left alone", () => {
  assert.equal(wrap('toast("Saved");').out, 'toast($T("Saved"));');
  assert.equal(wrap('x === "Saved"; y = { "Saved": 1 }; switch (z) { case "Saved": }').keys.length, 0);
  assert.equal(wrap('jsx("div", { className: cx("Big one", on && "On now"), children: "Read" })').keys.join(), "Read");
  assert.equal(wrap('const r = /"Not text"/g, d = a / b; f("Text")').keys.join(), "Text");
  assert.equal(wrap('import { a } from "Module"; a(b ? "One" : "Two")').keys.join(), "One,Two");
  assert.equal(wrap('e.types.includes("Files") || names.has("Files")').keys.length, 0);
  assert.equal(wrap('f(" Kept spaces ")').out, 'f(" " + $T("Kept spaces") + " ")');
});

test("a template keeps its English exactly and gives a translation its values", () => {
  assert.equal(wrap("f(`Moved ${n} of ${g(`all ${m}`)}`)").out, 'f(($EN ? `Moved ${n} of ${g(($EN ? `all ${m}` : $T("all %@", m)))}` : $T("Moved %@ of %@", n, g(($EN ? `all ${m}` : $T("all %@", m))))))');
  assert.equal(wrap('f(`${n} note${n === 1 ? "" : "s"} moved`)').out, 'f(($EN ? `${n} note${n === 1 ? "" : "s"} moved` : $T("%@ notes moved", n)))');
});

test("text beside values in a page is one text", () => {
  const { out, keys } = wrap('jsxs("p", { children: ["Version ", v, " is ready"] })');
  assert.deepEqual(keys, ["Version %@ is ready"]);
  assert.equal(out, 'jsxs("p", { children: ($EN ? ["Version ", v, " is ready"] : $T("Version %@ is ready", v)) })');
  assert.deepEqual(wrap('jsxs("p", { children: [jsx(Icon, {}), " Saved"] })').keys, ["Saved"]);
});

test("a translation takes the right plural and order, and unknown text stays", () => {
  const t = makeTranslator("cs", { "%@ notes": { at: 0, one: "%1$@ poznámka", few: "%1$@ poznámky", other: "%1$@ poznámek" }, "%@ in %@": "%2$@: %1$@", "Kept %@": "Zůstalo %1$@ %%" });
  assert.deepEqual([1, 3, 5].map((n) => t.text("%@ notes", n)), ["1 poznámka", "3 poznámky", "5 poznámek"]);
  assert.equal(t.text("%@ in %@", "a", "b"), "b: a");
  assert.equal(t.text("Kept %@", false), "Zůstalo  %");
  assert.equal(t.text("My note"), "My note");
  assert.equal(t.message("3 notes"), "3 poznámky");
  assert.equal(t.message("Kept $& it"), "Zůstalo $& it %");
  assert.equal(t.message("Something else"), "Something else");
});

test("the Mac catalog is read with this app's words", () => {
  const { cs, de } = readCatalog();
  assert.equal(cs["Recently Deleted"], "Nedávno smazané");
  assert.equal(cs["Runs on this computer · %@"], "Běží v tomto počítači · %1$@");
  assert.equal(de["Stored on this computer"], "Auf diesem Computer gespeichert");
  assert.equal(cs["%@ attachments"].few, "%1$@ přílohy");
});

test("every text a person can read has a Czech and a German translation", async () => {
  assert.deepEqual(await missingTexts(), []);
});

test("days are named in the app's language, like the Mac does", async () => {
  const { chipLabel, dayTitle, setDayLocale } = await import("../src/core/days.js");
  setDayLocale("cs-CZ");
  try { assert.match(dayTitle("2026-12-23"), /^středa 23\. prosince 2026$/); assert.match(chipLabel("2026-12-23T14:30", "2026-12-01"), /^st 23\. 12\. 14:30$/); } finally { setDayLocale(null); }
  assert.equal(dayTitle("2026-12-23"), "Wednesday 23 December 2026");
});
