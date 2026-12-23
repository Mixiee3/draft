// Bundles the renderer into dist/. The main process runs from source.
import { build, context } from "esbuild";
import { translate } from "./scripts/i18n/plugin.mjs";
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const watch = process.argv.includes("--watch");
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
for (const page of ["index", "installer"]) copyFileSync(`src/ui/${page}.html`, `dist/${page}.html`);
const options = {
  entryPoints: { app: "src/ui/main.jsx", document: "src/ui/css/document.css" },
  bundle: true, format: "esm", target: "chrome140", outdir: "dist", assetNames: "fonts/[name]",
  jsx: "automatic", jsxImportSource: "preact", loader: { ".woff2": "file" },
  plugins: [translate], minify: !watch, sourcemap: watch, logLevel: "warning",
};

/** Licence texts of everything the bundle contains, shipped as files of their own: Settings › About opens their folder. */
function writeLicences() {
  const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
  const names = readdirSync("node_modules").flatMap((n) => (n.startsWith("@") ? readdirSync(`node_modules/${n}`).map((m) => `${n}/${m}`) : [n]));
  const bundled = names.filter((n) => /^(@fontsource-variable\/|preact$|lucide-preact$|prosemirror-|orderedmap$|w3c-keyname$|rope-sequence$)/.test(n));
  const texts = bundled.map((n) => {
    const file = ["LICENSE", "LICENSE.md", "LICENSE.txt"].map((f) => `node_modules/${n}/${f}`).find(existsSync);
    return `${n} ${packages[`node_modules/${n}`]?.version ?? ""}\n\n${file ? readFileSync(file, "utf8").trim() : packages[`node_modules/${n}`]?.license ?? ""}`;
  });
  cpSync("assets/licenses", "dist/licenses", { recursive: true });
  copyFileSync("LICENSE", "dist/licenses/Draft.txt");
  writeFileSync("dist/licenses/THIRD-PARTY-LICENSES.txt", texts.join(`\n\n${"=".repeat(70)}\n\n`));
}
writeLicences();
await build({ entryPoints: ["tools/draft-sync.mjs", "tools/draft-mcp.mjs"], bundle: true, platform: "node", format: "esm", target: "node20", outdir: "dist", outExtension: { ".js": ".mjs" }, logLevel: "warning" });
// Its page is opened as a file, where the browser refuses modules.
await build({ ...options, entryPoints: { installer: "src/ui/installer.jsx" }, format: "iife", loader: { ...options.loader, ".png": "file" } });
if (watch) await (await context(options)).watch(); else await build(options);
console.log("built dist/");
