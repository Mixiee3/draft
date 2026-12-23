// Draft document JSON <-> ProseMirror nodes, without losing anything Draft's format says to keep
// (docs/FORMAT.md rule 2: unknown node types, unknown attributes and unknown marks survive verbatim).
//
// ProseMirror keeps only attributes its schema declares, so:
//   - declared attributes map 1:1 (null values are parked in `_x`, so "absent" and "null" stay distinct);
//   - every other attribute goes into the hidden `_x` attribute and is spread back on save;
//   - `_s` records shapes ProseMirror cannot express: "A" = `attrs: {}` present, "C" = `content: []` present;
//   - unknown node types become `unknownBlock` / `unknownInline` atoms holding the original JSON;
//   - unknown marks become `unknownMark` holding the original JSON.
import { schema } from "./schema.js";

const HIDDEN = new Set(["_x", "_s", "_look"]);

function declaredAttrs(spec) {
  return Object.keys(spec?.attrs ?? {}).filter((k) => !HIDDEN.has(k));
}

function splitAttrs(rawAttrs, declared) {
  const known = {};
  const extra = {};
  for (const [k, v] of Object.entries(rawAttrs ?? {})) {
    if (declared.includes(k) && v !== null) known[k] = v;
    else extra[k] = v;
  }
  return { known, extra };
}

function shapeFlags(raw) {
  let s = "";
  if (raw.attrs && typeof raw.attrs === "object" && Object.keys(raw.attrs).length === 0) s += "A";
  if (Array.isArray(raw.content) && raw.content.length === 0) s += "C";
  return s || null;
}

function markToPM(m) {
  const type = schema.marks[m.type];
  if (!type || m.type === "unknownMark") return { type: "unknownMark", attrs: { raw: m } };
  const { known, extra } = splitAttrs(m.attrs, declaredAttrs(type.spec));
  const attrs = { ...known };
  if (Object.keys(extra).length) attrs._x = extra;
  const s = shapeFlags(m);
  if (s) attrs._s = s;
  return Object.keys(attrs).length ? { type: m.type, attrs } : { type: m.type };
}

/** False when the children do not match what this schema allows; the block is then kept verbatim. */
function fits(type, n) {
  if (type.isLeaf) return !n.content?.length;
  if (type.isTextblock) return (n.content ?? []).every((c) => c.type === "text" ? c.text : schema.nodes[c.type]?.isInline || !schema.nodes[c.type]);
  let match = type.contentMatch;
  for (const c of n.content ?? []) {
    const known = schema.nodes[c.type];
    match = match?.matchType(known && !known.isInline ? known : schema.nodes.unknownBlock);
  }
  return !!match?.validEnd;
}

function nodeToPM(n, inTextblock) {
  if (n.type === "text") {
    const out = { type: "text", text: n.text ?? "" };
    if (n.marks?.length) out.marks = n.marks.map(markToPM);
    return out;
  }
  const type = schema.nodes[n.type];
  const isOurs = type && !["unknownBlock", "unknownInline", "text"].includes(n.type);
  const linkedText = n.type === "codeBlock" && n.content?.some((c) => c.type !== "text" || c.marks?.length);
  if (!isOurs || linkedText || !fits(type, n)) return { type: inTextblock ? "unknownInline" : "unknownBlock", attrs: { raw: n } };
  const { known, extra } = splitAttrs(n.attrs, declaredAttrs(type.spec));
  // Marks on non-text nodes are legal in Draft's Node struct; keep them with the extras.
  if (n.marks && !type.isInline) extra.__marks = n.marks;
  const attrs = { ...known };
  if (Object.keys(extra).length) attrs._x = extra;
  const s = shapeFlags(n);
  if (s) attrs._s = s;
  const out = { type: n.type, attrs };
  if (n.content?.length) out.content = n.content.map((c) => nodeToPM(c, type.isTextblock));
  if (n.marks && type.isInline) out.marks = n.marks.map(markToPM);
  return out;
}

/** Draft `content` JSON (the `doc` node) -> ProseMirror Node. */
export function draftToPM(draftDoc) {
  const { content, ...root } = draftDoc;
  const inBlockGroup = (n) => !schema.nodes[n.type] || (schema.nodes[n.type].spec.group ?? "").includes("block");
  const children = (content ?? []).map((n) => (inBlockGroup(n) ? nodeToPM(n, false) : { type: "unknownBlock", attrs: { raw: n } }));
  return schema.nodeFromJSON({ ...nodeToPM({ ...root, ...(content ? { content: [] } : {}) }, false), ...(children.length ? { content: children } : {}) });
}

function markFromPM(m) {
  if (m.type === "unknownMark") return m.attrs.raw;
  const out = { type: m.type };
  const attrs = rebuildAttrs(m.attrs);
  if (attrs) out.attrs = attrs;
  return out;
}

function rebuildAttrs(pmAttrs) {
  if (!pmAttrs) return null;
  const out = {};
  for (const [k, v] of Object.entries(pmAttrs)) {
    if (HIDDEN.has(k) || v === null) continue;
    out[k] = v;
  }
  const extra = { ...(pmAttrs._x ?? {}) };
  delete extra.__marks;
  Object.assign(out, extra);
  const keepEmpty = (pmAttrs._s ?? "").includes("A");
  return Object.keys(out).length || keepEmpty ? out : null;
}

function nodeFromPM(j) {
  if (j.type === "text") {
    const out = { type: "text", text: j.text };
    if (j.marks?.length) out.marks = j.marks.map(markFromPM);
    return out;
  }
  if (j.type === "unknownBlock" || j.type === "unknownInline") return j.attrs.raw;
  const out = { type: j.type };
  const attrs = rebuildAttrs(j.attrs);
  if (attrs) out.attrs = attrs;
  if (j.content?.length) out.content = j.content.map(nodeFromPM);
  else if ((j.attrs?._s ?? "").includes("C")) out.content = [];
  const blockMarks = j.attrs?._x?.__marks;
  if (blockMarks) out.marks = blockMarks;
  else if (j.marks?.length) out.marks = j.marks.map(markFromPM);
  return out;
}

/** ProseMirror Node -> Draft `content` JSON. */
export function pmToDraft(pmDoc) {
  return nodeFromPM(pmDoc.toJSON());
}

/** Sorted-keys JSON, the comparison form (Draft writes sorted keys: DraftJSON.encode). */
export function canonical(value) {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  }
  return v;
}

/**
 * Differences that carry no information, which ProseMirror normalises on load:
 * `marks: []` on text, adjacent text nodes with identical marks (joined), and mark order (ProseMirror
 * orders marks by schema rank). Applied to both sides before the "semantic" comparison.
 */
export function semanticNormalize(node) {
  if (!node || typeof node !== "object") return node;
  const out = { ...node };
  if (out.type === "text") {
    if (Array.isArray(out.marks) && out.marks.length === 0) delete out.marks;
    if (out.marks) out.marks = [...out.marks].sort((a, b) => canonical(a).localeCompare(canonical(b)));
    return out;
  }
  if (Array.isArray(out.content)) {
    const joined = [];
    for (const child of out.content.map(semanticNormalize)) {
      const prev = joined[joined.length - 1];
      if (prev?.type === "text" && child.type === "text" && canonical(prev.marks ?? []) === canonical(child.marks ?? [])) {
        joined[joined.length - 1] = { ...prev, text: prev.text + child.text };
      } else {
        joined.push(child);
      }
    }
    out.content = joined;
  }
  return out;
}
