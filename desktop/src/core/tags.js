// Which #words count as tags, and their default colours (Linking.swift, `Tags`).
export const TAG_PATTERN = /(?<![\p{L}\p{N}_#&/\\])#([\p{L}\p{N}_](?:[\p{L}\p{N}_/-]*[\p{L}\p{N}_])?)/gu;
export const TAG_PALETTE = ["#5b6cf0", "#e0679a", "#2fa37a", "#d9822b", "#8a5cd6", "#2b9bd9", "#c9a227", "#d14d4d"];
const HEX_LENGTHS = [3, 4, 6, 8];

export const rulesKey = (r) => `${r.ignoreHex}|${r.ignoreNumeric}|${r.custom.map((c) => c.toLowerCase()).sort().join(",")}`;

export function tagAllowed(tag, rules) {
  const t = tag.toLowerCase();
  if (rules.ignoreNumeric && /^\p{N}+$/u.test(t)) return false;
  if (rules.ignoreHex && HEX_LENGTHS.includes(t.length) && /^[0-9a-f]+$/.test(t)) return false;
  return !rules.custom.some((c) => c.toLowerCase().replace(/^[# ]+|[# ]+$/g, "") === t);
}

export function findTags(text, rules) {
  if (!text.includes("#")) return [];
  return [...text.matchAll(TAG_PATTERN)].filter((m) => tagAllowed(m[1], rules)).map((m) => ({ from: m.index, to: m.index + m[0].length, name: m[1] }));
}

export function defaultTagColor(tag) {
  let h = 5381;
  for (const c of tag.toLowerCase()) h = (Math.imul(h, 33) ^ c.codePointAt(0)) >>> 0;
  return TAG_PALETTE[h % TAG_PALETTE.length];
}

export const tagColor = (tag, settings) => settings.tagColors[tag.toLowerCase()] ?? defaultTagColor(tag);
