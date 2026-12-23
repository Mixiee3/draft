// The build step that offers every text of the interface for translation.
import { transform } from "esbuild";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LANGUAGES, pick, readCatalog } from "./catalog.mjs";
import { wrapTexts } from "./extract.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)), RUNTIME = path.join(ROOT, "src/ui/i18n.js");
/** Not the interface: text for files, for language models and for agents, and what goes into notes. */
const NOT_SHOWN = /src\/(core\/(agents\/|sync\/|seed|markdown|mdparse|zip|templates|styles-data|effectpresets|assistant\.js|slides|site|log|session|rank|diagnostics|importing|translate)|editor\/(agentedits|schema|inputrules|ids|adapter)|ui\/i18n\.js)/;
/** Texts of the main process that the page shows. */
const SENT = ["electron", "src/core"];

/** A single small word ("link", "task") is nearly always a name in the code; only the version comparison shows such words. */
const isWordOfCode = (key, file) => /^[a-z]+$/.test(key) && !file.endsWith("versiondiff.js");

const filesIn = (dir) => readdirSync(path.join(ROOT, dir), { recursive: true }).filter((f) => /\.(m?js|jsx)$/.test(f)).map((f) => path.join(ROOT, dir, f));
const isShown = (file) => !NOT_SHOWN.test(file.replaceAll("\\", "/"));

async function printed(file) {
  const { code } = await transform(readFileSync(file, "utf8"), { loader: file.endsWith("x") ? "jsx" : "js", jsx: "automatic", jsxImportSource: "preact", charset: "utf8", target: "chrome140" });
  return code;
}
async function textsOf(files) {
  const found = new Map();
  await Promise.all(files.map(async (file) => wrapTexts(await printed(file), (key) => { found.set(key, path.relative(ROOT, file)); return true; })));
  return found;
}
/** The translations the app can need. */
export async function usedMessages() {
  const files = [...filesIn("src/ui"), ...filesIn("src/editor"), ...SENT.flatMap(filesIn)], keys = [...(await textsOf(files)).keys()], catalog = readCatalog();
  return Object.fromEntries(LANGUAGES.map((l) => [l, pick(catalog[l], keys)]));
}

const IGNORED = new Set(readFileSync(new URL("./same.txt", import.meta.url), "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#")));
/** Looks like something to read: a capital or a space, not a key, a class or a name in the code. */
const isReadable = (key) => /^[“(…·]?\s*(\p{Lu}|%@.*\p{L}{2}|\p{L}+ .*\p{L})/u.test(key) && !/^((Ctrl|Shift|Alt|Mod)[-+ ]|Arrow[A-Z]|Page[UD]|(F\d+|Ctrl|Esc|Enter|Tab|Backspace)$|F3 \/)/.test(key) && !/^(\S*%@\S*|E[A-Z]{3,})$/.test(key) && !IGNORED.has(key);
export async function missingTexts() {
  const catalog = readCatalog(), found = await textsOf(["src/ui", "src/editor", "src/core"].flatMap(filesIn).filter(isShown)), keys = [...found.keys()].filter(isReadable);
  return keys.filter((k) => LANGUAGES.some((l) => !Object.hasOwn(pick(catalog[l], [k]), k))).map((k) => `${found.get(k)}\t${k}`).sort();
}

export const translate = {
  name: "translate",
  setup(build) {
    let messages = null;
    build.onStart(async () => {
      messages = usedMessages();
      mkdirSync(path.join(ROOT, "dist"), { recursive: true });
      writeFileSync(path.join(ROOT, "dist/messages.json"), JSON.stringify(await messages)); // for electron/texts.mjs
    });
    build.onResolve({ filter: /^draft:messages$/ }, () => ({ path: "messages", namespace: "draft" }));
    build.onLoad({ filter: /.*/, namespace: "draft" }, async () => ({ contents: JSON.stringify(await messages), loader: "json" }));
    build.onLoad({ filter: /src[\\/](ui|core|editor)[\\/].*\.jsx?$/ }, async ({ path: file }) => {
      if (!isShown(file)) return undefined;
      const { cs } = await messages, code = wrapTexts(await printed(file), (key) => Object.hasOwn(cs, key) && !isWordOfCode(key, file));
      return { contents: /\$T\(|\$EN \?/.test(code) ? `import { $T, $EN } from ${JSON.stringify(RUNTIME)};\n${code}` : code, loader: "js", resolveDir: path.dirname(file) };
    });
  },
};
