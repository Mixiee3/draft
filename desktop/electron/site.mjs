// Turns exported pages into a folder that works offline: one stylesheet, its fonts, pictures as files.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

const PLACEHOLDER = "<style>/*DOCUMENT_CSS*/</style>";
const PICTURE = /data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)/g;
const ASSET = /draft-app:\/\/asset\/([\w.%-]+)/g;

export async function siteFiles(pages, dist) {
  const files = new Map(), assets = new Set();
  const picture = (_all, type, data) => {
    const bytes = Buffer.from(data, "base64"), name = `backdrops/${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}.${type === "jpeg" ? "jpg" : "png"}`;
    files.set(name, bytes); // pages with the same look share one file
    return name;
  };
  const asset = (_all, name) => { const id = decodeURIComponent(name); assets.add(id); return `assets/${encodeURIComponent(id)}`; };
  for (const { path: name, html } of pages) {
    if (typeof name !== "string" || typeof html !== "string") throw new Error("Invalid argument");
    files.set(name, html.replace(PLACEHOLDER, '<link rel="stylesheet" href="document.css">').replace(PICTURE, picture).replace(ASSET, asset));
  }
  const css = await fs.readFile(path.join(dist, "document.css"), "utf8");
  files.set("document.css", css);
  for (const font of new Set(css.match(/fonts\/[\w.-]+\.woff2/g) ?? [])) files.set(font, await fs.readFile(path.join(dist, font)));
  return { files: [...files].map(([p, content]) => ({ path: p, content })), assets: [...assets] };
}
