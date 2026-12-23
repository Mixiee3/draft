// Exports: Markdown folder, copied Markdown, and a self-contained page for HTML, PDF and printing.
import { DOMSerializer } from "prosemirror-model";
import { collectionOf, display } from "../../core/collections.js";
import { aspectOf, effectiveCrop } from "../../core/cover.js";
import { effectCss } from "../../core/effects.js";
import { buildExport, collectDocs, renderMarkdown, uniquePaths } from "../../core/markdown.js";
import { resolveStyle, styleById } from "../../core/styles.js";
import { draftToPM } from "../../editor/adapter.js";
import { assetURL, schema } from "../../editor/schema.js";
import { backdropAsset, drawBackdrop } from "../draw.js";
import { getState } from "../store.js";
import { attempt, toast } from "./feedback.js";
import { ensureDoc, flushDocs } from "./save.js";

const api = window.draft;
const load = async (id) => { try { return await ensureDoc(id); } catch (e) { console.error(`Could not read ${id}:`, e); return null; } };
const titleOf = (id) => getState().library.docs[id]?.title || "Untitled";

export const exportMarkdown = (rootIds, name, groupByFolder = false) => attempt("Could not export", async () => {
  await flushDocs();
  const { library } = getState();
  const bundle = await buildExport({ rootIds, library, groupByFolder, load });
  const missingDocs = rootIds.length - bundle.files.filter((f) => f.path.endsWith(".md")).length;
  const result = await api.exportFiles(name || "Untitled", { files: bundle.files, assets: bundle.assets });
  if (!result) return;
  const problems = [missingDocs > 0 && `${missingDocs} document(s) could not be read`, result.missing.length && `${result.missing.length} attachment(s) were missing`].filter(Boolean);
  toast(problems.length ? `Exported, but ${problems.join(" and ")}.` : "Exported");
});

export async function copyMarkdown(id) {
  await flushDocs();
  const doc = await load(id);
  if (!doc) return;
  await api.copy(renderMarkdown(doc, { pageTitle: titleOf }).markdown);
  toast("Copied as Markdown");
}

const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Collections and effects need data the schema's static output does not have. */
function serializerFor(look, link) {
  const base = DOMSerializer.fromSchema(schema);
  const nodes = {
    ...base.nodes,
    collection: (n) => {
      const c = collectionOf(n);
      if (!c) return ["div"];
      const row = (tag, cells) => ["tr", ...cells.map((x) => [tag, x])];
      return ["div", { class: "d-collection" }, ["b", c.name || "Collection"], ["table", ["tbody", row("th", ["Name", ...c.fields.map((f) => f.name)]), ...c.items.map((it) => row("td", [linked(it.docId, ["span", titleOf(it.docId)]), ...c.fields.map((f) => display(c, it, f.id, titleOf))]))]]];
    },
  };
  const linked = (id, spec) => { const href = link?.(id); return href ? ["a", { href, class: "site-link" }, spec] : spec; };
  const card = (n) => linked(n.attrs.docId, base.nodes.pageCard(n));
  const colors = { accent: look.accent, text: look.textColor, page: look.pageColor };
  return new DOMSerializer({ ...nodes, pageCard: card }, { ...base.marks, ...(link ? { docLink: (m) => { const href = link(m.attrs.docId); return href ? ["a", { class: "d-doclink", href }, 0] : ["span", { class: "d-doclink" }, 0]; } } : {}), effect: (m) => ["span", { style: effectCss(m.attrs, colors) }, 0] });
}

function backdropCss(backdrop) {
  if (backdropAsset(backdrop)) return `background:center/cover url("${assetURL(backdropAsset(backdrop))}")`;
  if (backdrop.kind === "solid") return `background:${/^#[0-9a-f]{3,8}$/i.test(backdrop.color ?? "") ? backdrop.color : "#e9e6df"}`;
  const canvas = Object.assign(document.createElement("canvas"), { width: 1600, height: 1000 });
  drawBackdrop(canvas.getContext("2d"), canvas.width, canvas.height, backdrop);
  return `background:center/cover fixed url("${canvas.toDataURL("image/jpeg", 0.88)}")`;
}

/** The cover as the page shows it: cropped, at the crop's own shape. */
async function coverHtml(cover) {
  if (!cover?.assetId) return "";
  const img = Object.assign(new Image(), { src: assetURL(cover.assetId) });
  if (!(await img.decode().then(() => true, () => false))) return "";
  const aspect = img.naturalWidth / img.naturalHeight, c = effectiveCrop(cover, aspect);
  return `<div class="cover" style="aspect-ratio:${aspectOf(c, aspect).toFixed(4)}"><img src="${assetURL(cover.assetId)}" alt="" style="width:${100 / c.w}%;margin-left:${(-c.x / c.w) * 100}%;transform:translateY(${-c.y * 100}%)"></div>`;
}

async function pageHtml(id, { styled, paper, nav = "", link = null }) {
  const doc = await ensureDoc(id);
  const { library } = getState();
  const look = styled ? resolveStyle(doc.appearance, library.userStyles) : { ...styleById("paper").tokens, pageColor: "#ffffff" };
  const { pageVars, pageClass } = await import("../views/document.jsx");
  const body = document.createElement("div");
  body.append(serializerFor(look, link).serializeFragment(draftToPM(doc.content).content));
  const cover = await coverHtml(doc.appearance.cover);
  const vars = Object.entries(pageVars(look, false)).map(([k, v]) => `${k}:${v}`).join(";");
  const frame = paper ? "background:var(--page)" : styled ? backdropCss(look.backdrop) : "background:#fff";
  return `<!doctype html><html lang="${document.documentElement.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(doc.title || "Untitled")}</title><style>/*DOCUMENT_CSS*/</style></head>`
    + `<body class="export${paper ? " paper" : ""}" style="${escape(`${vars};${frame}`)}">${nav}<article class="${pageClass(look, library.settings)}">${cover}<div class="page-body"><h1 class="doc-title">${escape(doc.title || "Untitled")}</h1><div class="title-rule"></div><div class="editor"><div class="ProseMirror">${body.innerHTML}</div></div></div></article></body></html>`;
}

export const exportHtml = (id, kind, styled) => attempt("Could not export", async () => {
  await flushDocs();
  const saved = await api.exportHtml(titleOf(id), kind, await pageHtml(id, { styled, paper: kind === "pdf" }));
  if (saved) toast(`Saved ${kind.toUpperCase()}`);
});
export const printDoc = (id, styled = true) => attempt("Could not print", async () => { await flushDocs(); await api.printHtml(await pageHtml(id, { styled, paper: true })); });

/* ---------- Website ---------- */

/** The chosen documents with their nested pages, linked to each other and listed on an index page. */
export const exportSite = (rootIds, title) => attempt("Could not export the website", async () => {
  await flushDocs();
  const { library } = getState(), docs = await collectDocs(rootIds, load);
  const paths = uniquePaths(docs.map((d) => [d.id, titleOf(d.id)]), ".html", ["index.html"]);
  const link = (id) => (paths.has(id) ? encodeURIComponent(paths.get(id)) : null);
  const nav = `<nav class="site-nav"><a href="index.html">← ${escape(title)}</a></nav>`;
  const pages = [];
  for (const { id } of docs) pages.push({ path: paths.get(id), html: await pageHtml(id, { styled: true, paper: false, nav, link }) });
  const groups = Map.groupBy(rootIds.filter((id) => paths.has(id)).sort((a, b) => titleOf(a).localeCompare(titleOf(b))), (id) => library.folders.find((f) => f.id === library.docs[id]?.folderId)?.name ?? "Unsorted");
  const list = [...groups].map(([name, ids]) => `<h2>${escape(name)}</h2><ul>${ids.map((id) => `<li><a href="${link(id)}">${escape(titleOf(id))}</a></li>`).join("")}</ul>`).join("");
  const index = `<!doctype html><html lang="${document.documentElement.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title><style>/*DOCUMENT_CSS*/</style></head><body class="site-index"><main><h1>${escape(title)}</h1>${list}</main></body></html>`;
  const result = await api.exportSite(title, [{ path: "index.html", html: index }, ...pages]);
  if (!result) return;
  const lost = rootIds.length - rootIds.filter((id) => paths.has(id)).length, notes = [lost && `${lost} document(s) could not be read`, result.missing.length && `${result.missing.length} attachment(s) were missing`].filter(Boolean);
  toast(notes.length ? `Website exported, but ${notes.join(" and ")}.` : `Website with ${docs.length} page${docs.length === 1 ? "" : "s"} exported`);
});
