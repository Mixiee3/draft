// Space-wide search (Search.swift): words and "phrases" must match, -words must not; #tag, date:, before:,
// after:, link:, in:title filters; /regex/ or regex mode.
import { findAll, includesFolded } from "./text.js";

const SNIPPET_RADIUS = 60;
export class QueryError extends Error {}

const emptyQuery = () => ({ include: [], exclude: [], regex: null, tags: [], excludeTags: [], dates: [], before: null, after: null, links: [], titleOnly: false });

function toRegex(pattern) {
  try { return new RegExp(pattern, "giu"); } catch { throw new QueryError("Invalid regular expression"); }
}

export const isEmptyQuery = (q) => !q.include.length && !q.regex && !q.tags.length && !q.excludeTags.length && !q.dates.length && !q.before && !q.after && !q.links.length;

function applyWord(q, word, negate) {
  const lower = word.toLowerCase();
  const push = (k, v) => ({ ...q, [k]: [...q[k], v] });
  if (lower.startsWith("#") && lower.length > 1) return push(negate ? "excludeTags" : "tags", lower.slice(1));
  const [, key, value] = /^([a-z]+):(.+)$/is.exec(word) ?? [];
  switch (key?.toLowerCase()) {
    case "tag": return push(negate ? "excludeTags" : "tags", value.toLowerCase());
    case "date": return push("dates", value);
    case "before": return { ...q, before: value };
    case "after": return { ...q, after: value };
    case "link": return push("links", value);
    case "in": if (value.toLowerCase() === "title") return { ...q, titleOnly: true }; break;
    default:
  }
  return push(negate ? "exclude" : "include", word);
}

export function parseQuery(text, { regex = false } = {}) {
  if (regex) return { ...emptyQuery(), regex: text ? toRegex(text) : null };
  const slash = /(^|\s)\/(.+)\//s.exec(text);
  const rest = slash ? text.replace(slash[0], " ") : text;
  const start = { ...emptyQuery(), regex: slash ? toRegex(slash[2]) : null };
  return [...rest.matchAll(/(-(?=\S))?(?:"([^"]*)"|(\S+))/g)].reduce((q, [, minus, phrase, word]) => {
    if (phrase !== undefined) return phrase ? { ...q, [minus ? "exclude" : "include"]: [...q[minus ? "exclude" : "include"], phrase] } : q;
    const w = word.replace(/^"/, "");
    return w ? applyWord(q, w, !!minus) : q;
  }, start);
}

function snippetOf(body, range) {
  const flat = body.replaceAll("\n", " ");
  if (!range) return { snippet: flat.slice(0, SNIPPET_RADIUS * 2), match: null };
  const start = Math.max(0, range.from - SNIPPET_RADIUS), end = Math.min(flat.length, range.to + SNIPPET_RADIUS);
  const prefix = start > 0 ? "…" : "";
  const shift = prefix.length - start;
  return { snippet: prefix + flat.slice(start, end) + (end < flat.length ? "…" : ""), match: { from: range.from + shift, to: range.to + shift } };
}

const localDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

function passesFilters(q, m, entry, titleById) {
  const tags = (entry?.tags ?? []).map((t) => t.tag.toLowerCase());
  const hasTag = (t) => tags.some((x) => x === t || x.startsWith(`${t}/`));
  const day = m.dailyDate ?? localDay(m.updatedAt);
  const linksTo = (term) => (entry?.links ?? []).some((l) => l.doc === term || includesFolded(titleById(l.doc), term));
  return q.tags.every(hasTag) && !q.excludeTags.some(hasTag) && q.dates.every((d) => day.startsWith(d))
    && (!q.before || day < q.before) && (!q.after || day > q.after) && q.links.every(linksTo);
}

function regexHit(q, m, body) {
  const ranges = [...body.matchAll(q.regex)].filter((x) => x[0]).map((x) => ({ from: x.index, to: x.index + x[0].length }));
  const titleMatch = m.title.search(q.regex) >= 0;
  return (q.titleOnly ? titleMatch : ranges.length || titleMatch) ? { meta: m, count: ranges.length, titleMatch, ...snippetOf(body, ranges[0]) } : null;
}

/** One result per document, best first. */
export function search(q, docs, { index = { entries: {} } } = {}) {
  if (isEmptyQuery(q)) return [];
  const byId = new Map(docs.map((m) => [m.id, m.title]));
  const hit = (m) => {
    const all = q.titleOnly ? m.title : m.searchText || m.title;
    if (!passesFilters(q, m, index.entries[m.id], (id) => byId.get(id) ?? "")) return null;
    const has = (t) => includesFolded(all, t) || includesFolded(m.title, t);
    if (!q.include.every(has) || q.exclude.some(has)) return null;
    const nl = m.searchText.indexOf("\n");
    const body = nl < 0 ? "" : m.searchText.slice(nl + 1);
    if (q.regex) return regexHit(q, m, body);
    const found = q.include.map((t) => findAll(body, t));
    return {
      meta: m, count: found.reduce((n, r) => n + r.length, 0), titleMatch: q.include.some((t) => includesFolded(m.title, t)),
      ...snippetOf(body, found.find((r) => r.length)?.[0]),
    };
  };
  return docs.map(hit).filter(Boolean)
    .sort((a, b) => Number(b.titleMatch) - Number(a.titleMatch) || b.count - a.count || b.meta.updatedAt - a.meta.updatedAt);
}
