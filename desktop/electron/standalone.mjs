// Makes an exported page self-contained: stylesheet, the fonts it needs and its images are embedded.
import { promises as fs } from "node:fs";
import path from "node:path";

const TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp", svg: "image/svg+xml" };
const FAMILIES = { system: "Inter Variable", serif: "Source Serif 4 Variable", mono: "JetBrains Mono Variable", rounded: "Nunito Variable" };
const PLACEHOLDER = "/*DOCUMENT_CSS*/";

function covers(range, codes) {
  return range.split(",").some((part) => {
    const [from, to] = part.trim().replace(/^U\+/i, "").split("-");
    const low = Number.parseInt(from.replaceAll("?", "0"), 16), high = Number.parseInt(to ?? from.replaceAll("?", "F"), 16);
    return codes.some((c) => c >= low && c <= high);
  });
}

/** Keeps only the font files whose family and characters appear in the page. */
async function embedFonts(css, html, dist) {
  const codes = [...new Set(html)].map((c) => c.codePointAt(0));
  const used = Object.entries(FAMILIES).filter(([name]) => html.includes(`font-${name}`)).map(([, family]) => family);
  if (/<(code|pre)\b/.test(html)) used.push(FAMILIES.mono);
  const faces = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
  let out = css;
  for (const face of faces) {
    const range = /unicode-range:([^;}]+)/i.exec(face)?.[1];
    const file = /url\(["']?([^"')]+\.woff2)["']?\)/.exec(face)?.[1];
    const wanted = used.some((f) => face.includes(f)) && file && (!range || covers(range, codes)) && (!/font-style:\s*italic/.test(face) || /<em\b/.test(html));
    if (!wanted) { out = out.replace(face, () => ""); continue; }
    const data = await fs.readFile(path.join(dist, file));
    out = out.replace(face, () => face.replace(/url\([^)]+\)/, `url(data:font/woff2;base64,${data.toString("base64")})`));
  }
  return out;
}

async function embedImages(html, vault) {
  let out = html;
  for (const url of new Set(html.match(/draft-app:\/\/asset\/[\w.%-]+/g) ?? [])) {
    const id = decodeURIComponent(url.slice("draft-app://asset/".length));
    const data = await fs.readFile(vault.assetPath(id)).catch(() => null); // a missing image keeps its alt text
    out = out.replaceAll(url, data ? `data:${TYPES[id.split(".").pop().toLowerCase()] ?? "application/octet-stream"};base64,${data.toString("base64")}` : "data:,");
  }
  return out;
}

export async function standalone(html, { vault, dist }) {
  const css = await embedFonts(await fs.readFile(path.join(dist, "document.css"), "utf8"), html, dist);
  return embedImages(html.replace(PLACEHOLDER, () => css.replaceAll("</", "<\\/")), vault);
}
