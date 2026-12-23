// What Draft reads from the web, and only after it was turned on: Openverse pictures and link previews (Online.swift).
const SEARCH = "https://api.openverse.org/v1/images/";
const PAGE_SIZE = 18, TITLE_MAX = 200, SUMMARY_MAX = 300;
const ENTITIES = { "&quot;": '"', "&#39;": "'", "&lt;": "<", "&gt;": ">", "&amp;": "&" };

export function imageSearchURL(query, base = SEARCH) {
  const q = query.trim();
  return q ? `${base}?${new URLSearchParams({ q, page_size: String(PAGE_SIZE), mature: "false" })}` : null;
}

const isHttps = (url) => typeof url === "string" && url.startsWith("https://");
/** The pictures in Openverse's answer. `allowed` says which addresses may be loaded. */
export function imagesFrom(answer, allowed = isHttps) {
  if (!Array.isArray(answer?.results)) throw new Error("Openverse gave an answer Draft could not read.");
  const word = (v) => (typeof v === "string" && v ? v : null);
  return answer.results.filter((r) => r && allowed(r.url)).map((r) => ({ id: String(r.id), url: r.url, thumbnail: allowed(r.thumbnail) ? r.thumbnail : r.url, title: word(r.title), creator: word(r.creator), license: word(r.license) }));
}
export const imageTip = ({ title, creator, license }) => [title, creator && `by ${creator}`, license && `CC ${license.toUpperCase()}`].filter(Boolean).join(" · ");

/** A single web address on its own: what becomes a preview card when pasted. */
export function soleURL(text) {
  const t = text.trim();
  if (!/^https?:\/\/\S+$/i.test(t)) return null;
  try { return new URL(t).href; } catch { return null; } // not an address after all
}
export const siteOf = (url) => new URL(url).hostname.replace(/^www\./, "");

const decoded = (s) => s.replace(/&(?:quot|#39|lt|gt|amp);/g, (e) => ENTITIES[e]).trim();
/** The value of a page's first `<meta>` with one of these names. */
function meta(html, names) {
  const tags = html.match(/<meta\s[^>]*>/gi) ?? [];
  const attribute = (tag, name) => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag); return m && (m[1] ?? m[2]); };
  for (const name of names) {
    const tag = tags.find((t) => (attribute(t, "property") ?? attribute(t, "name"))?.toLowerCase() === name && attribute(t, "content")?.trim());
    if (tag) return decoded(attribute(tag, "content"));
  }
  return null;
}
export function previewFrom(html, url) {
  const site = meta(html, ["og:site_name"]) ?? siteOf(url);
  const title = meta(html, ["og:title", "twitter:title"]) ?? decoded(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  return { url, title: (title || site).slice(0, TITLE_MAX), summary: meta(html, ["og:description", "description"])?.slice(0, SUMMARY_MAX) ?? null, site };
}
