// Draft in Czech and German: the interface is translated, what the person wrote is not.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { launch, sleep } from "./driver.mjs";

const TEXTS = {
  cs: { settings: "Nastavení", rail: "Nedávno smazané", all: "Všechny dokumenty", saved: "Uloženo", tasks: "Úkoly", calendar: "Kalendář" },
  de: { settings: "Einstellungen", rail: "Zuletzt gelöscht", all: "Alle Dokumente", saved: "Gesichert", tasks: "Aufgaben", calendar: "Kalender" },
};
const PANES = ["appearance", "editor", "space", "daily", "tags", "templates", "sync", "assistant", "agents", "advanced", "data", "recovery", "privacy", "updates", "help", "stats", "about"];

for (const [language, says] of Object.entries(TEXTS)) {
  test(`the app in ${language}`, async () => {
    const app = await launch({ language });
    const shot = (name) => (process.env.SHOTS ? app.screenshot(`${process.env.SHOTS}/${language}-${name}.png`) : null);
    const has = (text) => app.waitFor(text, `document.body.innerText.includes(${JSON.stringify(text)})`);
    try {
      await has(says.rail); await has(says.all);
      assert.equal(await app.run("document.documentElement.lang"), language);
      await shot("home");
      await app.press("ctrl+n"); await sleep(300);
      await app.type("Settings\nThe word Tasks stays as it was typed.");
      await has(says.saved);
      assert.equal(await app.run("document.querySelector('.tab.on, .tab[aria-selected=true], .tab')?.textContent.includes('Settings') || [...document.querySelectorAll('.tab')].some((t) => t.textContent.includes('Settings'))"), true, "a title is never translated");
      assert.ok(await app.run("document.querySelector('.ProseMirror').textContent.includes('The word Tasks')"));
      await app.press("ctrl+shift+i"); await sleep(200); await shot("document");
      await app.press("ctrl+alt+shift+1"); await has(says.calendar); await sleep(200); await shot("calendar");
      await app.press("ctrl+alt+shift+2"); await has(says.tasks); await sleep(200); await shot("tasks");
      await app.press("ctrl+,"); await has(says.settings);
      const panes = await app.run("document.querySelectorAll('.rail nav button, .rail .row').length");
      assert.ok(panes >= PANES.length, `${panes} panes`);
      for (let i = 0; i < PANES.length; i++) {
        await app.run(`document.querySelectorAll('.rail nav button, .rail .row')[${i}].click()`);
        await sleep(150);
        await shot(`settings-${PANES[i]}`);
      }
      assert.deepEqual(app.problems, []);
    } finally { app.kill(); await app.exited; rmSync(app.dir, { recursive: true, force: true }); }
  });
}
