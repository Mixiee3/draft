// Markdown export with a lossless draft-export.json beside it (Markdown.swift).
import { nodeText, walk } from "./blocks.js";
import { collectionOf, display } from "./collections.js";
import { encodeJSON } from "./json.js";

const escape = (s) => s.replace(/[\\`*_[\]#<>|~=]/g, "\\$&");
const encodePath = (p) => p.split("/").map(encodeURIComponent).join("/").replaceAll("%3A", ":");
const WRAP = { bold: ["**", "**"], italic: ["*", "*"], strike: ["~~", "~~"], underline: ["<u>", "</u>"], highlight: ["==", "=="] };
const LOSS = {
  highlight: "Highlight colors are exported as plain ==highlight==.",
  textStyle: "Text colors are not representable in Markdown.",
  effect: "Text effects are not representable in Markdown.",
  block: "Block colors and decorations are not representable in Markdown.",
  align: "Text alignment is not representable in Markdown.",
  callout: "Callouts are exported as quotes with their icon.",
  toggle: "Toggle lists are exported as bulleted lists (always expanded).",
  size: "Image sizes are not representable in Markdown.",
  collection: "Collections are exported as a table plus one page per item; views and filters are kept in draft-export.json.",
};

/** Names Windows keeps for devices, with any extension. */
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
export function safeFileName(title, fallback = "Untitled") {
  const s = title.normalize("NFC").replace(/[/\\?%*:|"<>]/g, "-").replace(/[\u0000-\u001f]/g, "")
    .split(/\s+/).filter(Boolean).join(" ").replace(/^\.+/, "").slice(0, 120).replace(/[. ]+$/, "");
  return WINDOWS_DEVICE.test(s) ? `${s}_` : s || fallback;
}

export function inlineMarkdown(nodes, ctx) {
  return (nodes ?? []).map((n) => {
    if (n.type === "hardBreak") return "  \n";
    if (n.type !== "text" || !n.text) return "";
    const marks = n.marks ?? [];
    const attr = (type, k) => marks.find((m) => m.type === type)?.attrs?.[k];
    const isCode = marks.some((m) => m.type === "code");
    const [, lead, core, trail] = /^( *)(.*?)( *)$/s.exec(isCode ? n.text : escape(n.text));
    if (!core) return lead + trail;
    let out = isCode ? `\`${core}\`` : core;
    for (const m of marks) {
      if (WRAP[m.type]) out = WRAP[m.type][0] + out + WRAP[m.type][1];
      if (LOSS[m.type] && (m.type === "effect" || m.attrs?.color)) ctx.lossy.add(LOSS[m.type]);
    }
    const href = attr("link", "href"), docId = attr("docLink", "docId"), date = attr("date", "date");
    if (href) out = `[${out}](${href})`;
    const page = docId && ctx.pageLink(docId);
    if (page) out = `[${out}](${encodePath(page)})`;
    if (date) out = date.replace("T", " ");
    return lead + out + trail;
  }).join("");
}

const inline = (n, ctx) => inlineMarkdown(n.content, ctx);
const quote = (lines) => lines.map((l) => (l ? `> ${l}` : ">"));

function listLines(n, ctx) {
  if (n.type === "toggleList") ctx.lossy.add(LOSS.toggle);
  const start = n.attrs?.start ?? 1;
  return (n.content ?? []).flatMap((item, i) => {
    const marker = item.type === "taskItem" ? (item.attrs?.checked ? "- [x] " : "- [ ] ") : n.type === "orderedList" ? `${start + i}. ` : "- ";
    const pad = " ".repeat(marker.length);
    const [first, ...rest] = item.content ?? [];
    const [head = "", ...tail] = first ? blockLines(first, ctx) : [];
    const more = rest.flatMap((c) => [...(c.type === "paragraph" ? [""] : []), ...blockLines(c, ctx)]);
    return [marker + head, ...[...tail, ...more].map((l) => (l ? pad + l : l))];
  });
}

function tableLines(n, ctx) {
  const rows = (n.content ?? []).map((r) => (r.content ?? []).map((c) => inline(c, ctx).replaceAll("  \n", "<br>")));
  const cols = Math.max(0, ...rows.map((r) => r.length));
  const line = (r) => `| ${Array.from({ length: cols }, (_, i) => r[i] ?? "").join(" | ")} |`;
  return rows.length ? [line(rows[0]), `| ${Array(cols).fill("---").join(" | ")} |`, ...rows.slice(1).map(line)] : [];
}

function collectionLines(n, ctx) {
  const c = collectionOf(n);
  if (!c) return [];
  ctx.lossy.add(LOSS.collection);
  const row = (it) => {
    const name = escape(ctx.pageTitle(it.docId)), link = ctx.pageLink(it.docId);
    return `| ${[link ? `[${name}](${encodePath(link)})` : name, ...c.fields.map((f) => escape(display(c, it, f.id, ctx.pageTitle)))].join(" | ")} |`;
  };
  return [`**${escape(c.name)}**`, "", `| ${["Name", ...c.fields.map((f) => escape(f.name))].join(" | ")} |`, `|${" --- |".repeat(c.fields.length + 1)}`, ...c.items.map(row)];
}

const renderers = {
  paragraph: (n, ctx) => { const t = inline(n, ctx); return [n.attrs?.variant === "caption" && t ? `<small>${t}</small>` : t]; },
  heading: (n, ctx) => [`${"#".repeat(Math.min(6, n.attrs?.level ?? 1))} ${inline(n, ctx)}`],
  blockquote: (n, ctx) => quote(joinBlocks(n.content ?? [], ctx)),
  callout: (n, ctx) => { ctx.lossy.add(LOSS.callout); const [a = "", ...rest] = joinBlocks(n.content ?? [], ctx); return quote([`${n.attrs?.icon ?? "💡"} ${a}`, ...rest]); },
  pageBreak: () => ['<div style="page-break-after: always"></div>'],
  codeBlock: (n) => ["```" + (n.attrs?.language ?? ""), ...nodeText(n).split("\n"), "```"],
  horizontalRule: () => ["---"],
  image: (n, ctx) => {
    const a = n.attrs ?? {};
    if (a.assetId) ctx.assets.push(a.assetId);
    if (a.width != null) ctx.lossy.add(LOSS.size);
    return [`![${escape(a.alt ?? "")}](${a.assetId ? encodePath(ctx.assetPath(a.assetId)) : a.src ?? ""})`, ...(a.caption ? [`*${escape(a.caption)}*`] : [])];
  },
  file: (n, ctx) => {
    const { name = "File", assetId } = n.attrs ?? {};
    if (!assetId) return [escape(name)];
    ctx.assets.push(assetId);
    return [`[${escape(name)}](${encodePath(ctx.assetPath(assetId))})`];
  },
  table: tableLines, collection: collectionLines,
  linkPreview: (n) => { const u = n.attrs?.url ?? ""; return [`[${escape(n.attrs?.title || u)}](${u})`]; },
  pageCard: (n, ctx) => {
    const title = escape(n.attrs?.title || "Untitled page");
    const link = n.attrs?.docId && ctx.pageLink(n.attrs.docId);
    return [link ? `[${title}](${encodePath(link)})` : `**${title}**`];
  },
  bulletList: listLines, orderedList: listLines, taskList: listLines, toggleList: listLines,
};

function blockLines(n, ctx) {
  const a = n.attrs ?? {};
  if (a.blockColor || (a.decoration && a.decoration !== "none")) ctx.lossy.add(LOSS.block);
  if (a.textAlign && a.textAlign !== "left") ctx.lossy.add(LOSS.align);
  if (renderers[n.type]) return renderers[n.type](n, ctx);
  if (!n.content && !n.text) ctx.lossy.add(`Unknown block “${n.type}” was skipped in Markdown (kept in draft-export.json).`);
  return [inline(n, ctx)];
}

const joinBlocks = (nodes, ctx) => nodes.flatMap((n, i) => [...(i ? [""] : []), ...blockLines(n, ctx)]);

export function renderMarkdown(doc, { assetPath = (a) => `assets/${a}`, pageLink = () => null, pageTitle = () => "Untitled" } = {}) {
  const ctx = { assets: [], lossy: new Set(), assetPath, pageLink, pageTitle };
  const lines = [...(doc.title ? [`# ${escape(doc.title)}`, ""] : []), ...joinBlocks(doc.content.content ?? [], ctx)];
  return { markdown: `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`, assets: ctx.assets, lossy: [...ctx.lossy].sort() };
}

/** Markdown for the selected blocks (Copy as Markdown). */
export const blocksToMarkdown = (blocks) => renderMarkdown({ title: "", content: { content: blocks } }).markdown;

export async function collectDocs(rootIds, load) {
  const docs = new Map(), queue = [...rootIds];
  while (queue.length) {
    const id = queue.shift();
    if (docs.has(id)) continue;
    const doc = await load(id);
    if (!doc) continue;
    docs.set(id, doc);
    walk(doc.content, (n) => {
      if (n.type === "pageCard" && n.attrs?.docId) queue.push(n.attrs.docId);
      collectionOf(n)?.items.forEach((it) => queue.push(it.docId));
    });
  }
  return [...docs.values()];
}

/** A file path for every [id, title, folder name]; the same name twice gets a number. */
export function uniquePaths(rows, ext, taken = []) {
  const used = new Set(taken), paths = new Map();
  for (const [id, title, folder] of rows) {
    const base = (folder ? `${safeFileName(folder)}/` : "") + safeFileName(title);
    let p = base + ext;
    for (let i = 2; used.has(p.toLowerCase()); i++) p = `${base} ${i}${ext}`;
    used.add(p.toLowerCase());
    paths.set(id, p);
  }
  return paths;
}

/** One .md per document (nested pages included and linked) plus the native documents as JSON. */
export async function buildExport({ rootIds, library, groupByFolder, load }) {
  const docs = await collectDocs(rootIds, load);
  const { docs: metas, folders } = library;
  const folderOf = (id) => groupByFolder && folders.find((f) => f.id === metas[id]?.folderId)?.name;
  const paths = uniquePaths(docs.map(({ id }) => [id, metas[id]?.title ?? "", folderOf(id)]), ".md");
  const pageTitle = (id) => metas[id]?.title || "Untitled";
  const rendered = docs.map((doc) => {
    const up = "../".repeat(paths.get(doc.id).split("/").length - 1);
    const r = renderMarkdown(doc, { pageTitle, assetPath: (a) => `${up}assets/${a}`, pageLink: (id) => (paths.has(id) ? up + paths.get(id) : null) });
    return { path: paths.get(doc.id), ...r };
  });
  const native = {
    format: "draft-export", formatVersion: 1, docs, metas: docs.map((d) => metas[d.id]).filter(Boolean),
    folders: folders.filter((f) => docs.some((d) => metas[d.id]?.folderId === f.id)),
    styles: (library.userStyles ?? []).filter((s) => docs.some((d) => d.appearance.styleId === s.id)),
  };
  return {
    files: [...rendered.map((r) => ({ path: r.path, content: r.markdown })), { path: "draft-export.json", content: encodeJSON(native, { pretty: true }) }],
    assets: [...rendered.flatMap((r) => r.assets), ...docs.map((d) => d.appearance.cover?.assetId).filter(Boolean)],
    lossy: [...new Set(rendered.flatMap((r) => r.lossy))].sort(),
  };
}
