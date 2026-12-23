// Changes an agent may propose, and the rules they must pass (AgentEdits.swift). A proposal is data:
// Draft shows it, and applies it only when the user says so.
import { BLOCK_EFFECTS, SPECTRUM_SPEEDS, TEXT_EFFECTS } from "../effects.js";
import { contrast } from "../color.js";
import { isDay } from "../days.js";
import { newId, nowMs } from "../ids.js";
import { isObject } from "../json.js";
import { folderPath } from "../library.js";
import { allStyles, stopContrast, styleById } from "../styles.js";
import { spectrumPalettes } from "../styles-data.js";

export class AgentError extends Error {}
export const refuse = (message) => { throw new AgentError(message); };
const need = (ok, message) => { if (!ok) refuse(message); };

const ID = /^[A-Za-z0-9_-]{1,64}$/, HEX = /^#[0-9a-f]{6}$/i, REVISION = /^[0-9a-f]{64}$/, ASSET = /^[a-f0-9]{16,64}\.[a-z0-9]{1,10}$/;
const LINK = /^(https?:\/\/|mailto:|draft:\/\/)/i, TAG = /^#[\p{L}\p{N}_/-]{1,40}$/u;
const SPECTRUM_LENGTH = 200;
export const SEPARATORS = ["default", "line", "strong", "dotted", "dots", "wave", "tape", "page_break"];
export const DOCUMENT_ACTIONS = new Set(["create_document", "rename_document", "move_document", "create_folder", "delete_document", "rename_folder", "create_style"]);
const STANDALONE = new Set([...DOCUMENT_ACTIONS, "replace_document", "document_style", "document_backdrop"]);
export const TABLE_ACTIONS = new Set(["table_set_cell", "table_insert_row", "table_delete_row", "table_move_row", "table_insert_column", "table_delete_column", "table_move_column"]);
export const COLLECTION_ACTIONS = new Set(["collection_add_item", "collection_update_item", "collection_delete_item", "collection_move_item", "collection_add_field", "collection_rename_field", "collection_delete_field", "collection_set_view", "collection_add_view"]);
export const FILE_ACTIONS = new Set(["insert_image", "insert_file"]);
export const DESTRUCTIVE = new Set(["delete_block", "replace_document", "move_document", "delete_document", "table_delete_row", "table_delete_column", "collection_delete_item", "collection_delete_field"]);

const CHOICES = {
  heading: ["body", "title", "subtitle", "heading", "strong", "caption"], insert_separator: SEPARATORS, separator_style: SEPARATORS,
  block_kind: ["body", "quote", "callout", "code"], decoration: ["none", ...BLOCK_EFFECTS.map((e) => e.kind)], list: ["bullet", "numbered", "task", "none"],
  font: ["document", "system", "serif", "mono", "rounded"], align: ["left", "center", "right", "justify"], task_checked: ["true", "false"],
};
const PHRASE = new Set(["bold", "italic", "underline", "strike", "code", "highlight", "text_color", "text_effect", "link", "unlink", "link_note"]);
export const isPhrase = (action) => PHRASE.has(action);

/* ---------- Values ---------- */

const numbers = (s) => s.split(",").map(Number);
const inRange = (list, max) => list.every((n) => Number.isFinite(n) && n >= 0 && n <= max);
/** `glow?color=#ff4fd8&intensity=0.7` or `spectrum:aurora:slow:forward` as the attributes of an `effect` mark; null when malformed. */
export function parseEffect(value) {
  const text = value ?? "";
  if (/^spectrum(:|$)/.test(text)) {
    const [, palette, speed, direction, more] = text.split(":");
    const ok = more === undefined && (!palette || spectrumPalettes.some((p) => p.id === palette)) && (!speed || Object.hasOwn(SPECTRUM_SPEEDS, speed)) && (!direction || ["forward", "backward"].includes(direction));
    return ok ? { kind: "spectrum", palette: palette || spectrumPalettes[0].id, speed: speed || "slow", direction: direction || "forward" } : null;
  }
  const [kind, query] = text.split(/\?(.*)/s);
  if (kind === "spectrum" || !TEXT_EFFECTS.some((e) => e.kind === kind)) return null;
  const out = { kind };
  for (const [key, v] of (query ? query.split("&") : []).map((pair) => pair.split(/=(.*)/s))) {
    const list = numbers(v ?? "");
    if (key === "color" && HEX.test(v)) out.color = v.toLowerCase();
    else if (key === "stops" && v?.split(",").length >= 2 && v.split(",").length <= 5 && v.split(",").every((c) => HEX.test(c))) out.stops = v.toLowerCase();
    else if (key === "angle" && v && inRange(list, 360) && list.length === 1) [out.angle] = list;
    else if (key === "intensity" && v && inRange(list, 1) && list.length === 1) [out.intensity] = list;
    else if (key === "at" && v && inRange(list, 100) && list.length <= 5 && list.every((n, i) => !i || n >= list[i - 1])) out.at = v;
    else if (key === "focus" && v && list.length === 2 && inRange(list, 1)) [out.focusX, out.focusY] = list;
    else return null;
  }
  return out;
}

function objectFrom(json, limit, message) {
  try { const v = json && json.length <= limit ? JSON.parse(json) : null; if (isObject(v)) return v; } catch { /* refused below */ }
  return refuse(message);
}
const unit = (n) => n === undefined || (Number.isFinite(n) && n >= 0 && n <= 1);

/** A gradient backdrop from JSON; never an image. */
export function parseBackdrop(json) {
  const v = typeof json === "string" ? objectFrom(json, 4_000, "document_backdrop needs JSON with stops (and optional angle, radial, focusX, focusY).") : json;
  const stops = Array.isArray(v?.stops) ? v.stops : [];
  need(stops.length >= 2 && stops.length <= 8 && stops.every((s) => HEX.test(s?.color ?? "") && Number.isFinite(s.at) && unit(s.at) && unit(s.opacity))
    && (v.angle === undefined || (v.angle >= 0 && v.angle <= 360)) && unit(v.focusX) && unit(v.focusY), "document_backdrop needs 2–8 stops with #RRGGBB colors and positions, opacity and focus between 0 and 1, angle 0–360.");
  const backdrop = {
    kind: "gradient", angle: v.angle ?? 135, stops: stops.map(({ color, at, opacity }) => ({ color, at, ...(opacity === undefined ? {} : { opacity }) })),
    ...(v.radial === true ? { radial: true } : {}), ...(v.focusX === undefined ? {} : { focusX: v.focusX }), ...(v.focusY === undefined ? {} : { focusY: v.focusY }),
  };
  const jump = stopContrast(backdrop);
  need(jump <= 4.5, `These colors jump ${jump.toFixed(1)}:1 across the backdrop; keep it at 4.5:1 or less so toolbar buttons stay visible.`);
  return backdrop;
}

/** The tokens of a proposed style; text must stay readable. */
export function parseStyle(json, userStyles = []) {
  const v = objectFrom(json, 8_000, "create_style needs JSON (base, backdrop, pageColor, textColor, accent, font, separator).");
  for (const c of [v.pageColor, v.textColor, v.accent]) need(c === undefined || HEX.test(c), "Style colors must be #RRGGBB.");
  need(v.base === undefined || allStyles(userStyles).some((s) => s.id === v.base), `Unknown base style ${v.base}.`);
  need(v.font === undefined || CHOICES.font.slice(1).includes(v.font), "font must be system, serif, mono or rounded.");
  need(v.separator === undefined || SEPARATORS.slice(1, -1).includes(v.separator), `Unknown separator ${v.separator}.`);
  const picked = Object.fromEntries(["pageColor", "textColor", "accent", "font", "separator"].filter((k) => v[k] !== undefined).map((k) => [k, v[k]]));
  const tokens = { ...styleById(v.base ?? "paper", userStyles).tokens, ...picked, ...(v.backdrop === undefined ? {} : { backdrop: parseBackdrop(v.backdrop) }) };
  const text = contrast(tokens.textColor, tokens.pageColor), accent = contrast(tokens.accent, tokens.pageColor);
  need(text >= 4.5, `Text on the page reads at ${text.toFixed(1)}:1; it needs 4.5:1.`);
  need(accent >= 3, `The accent reads at ${accent.toFixed(1)}:1 on the page; it needs 3:1.`);
  return { base: v.base ?? "paper", tokens };
}

/* ---------- One edit ---------- */

const bytes = (s) => new TextEncoder().encode(s ?? "").length;
const markdown = (e, limit) => need(e.text?.trim() && bytes(e.text) <= limit, `${e.action} needs Markdown text under ${limit / 1000} KB.`);
const oneLine = (s, max) => typeof s === "string" && s.trim() !== "" && s.length <= max && !s.includes("\n");
const folderField = (e) => need(e.value === undefined || e.value === "unsorted" || ID.test(e.value), "Invalid folder ID.");
const spaceField = (e) => need(e.target === undefined || ID.test(e.target), "Invalid Space ID.");
const target = (e, what) => need(ID.test(e.target ?? ""), `${e.action} needs the ${what} in target.`);
const anchor = (e, what) => need(ID.test(e.value ?? ""), `${e.action} needs the anchor ${what} in value.`);
export function checkFolderName(name) {
  const n = name?.trim() ?? "";
  need(n && n.length <= 120, "A folder name needs 1–120 characters.");
  need(!/[/\n]/.test(n) && n !== "." && n !== "..", "A folder name can't contain “/” or line breaks, or be “.” or “..”. Create nested folders one level at a time.");
  return n;
}

const RULES = {
  replace_document: (e) => markdown(e, 100_000), append: (e) => markdown(e, 50_000), insert_blocks: (e) => markdown(e, 50_000),
  document_style: (e) => need(ID.test(e.value ?? ""), "document_style needs a style ID."),
  document_backdrop: (e) => parseBackdrop(e.value),
  replace_text: (e) => need(typeof e.text === "string" && typeof e.expectedText === "string" && !e.text.includes("\n") && Math.max(e.text.length, e.expectedText.length) <= 20_000, "replace_text needs one line of Markdown and the exact current block text."),
  block_color: (e) => need(HEX.test(e.value ?? ""), "Color must be a six-digit hex value."),
  highlight: (e) => RULES.block_color(e), text_color: (e) => RULES.block_color(e),
  text_effect: (e) => {
    need(e.value === "none" || parseEffect(e.value), `text_effect needs one of: ${TEXT_EFFECTS.map((x) => x.kind).join(", ")}, spectrum:<palette>:<speed>:<direction>, none.`);
    need(!e.value.startsWith("spectrum") || (e.text ?? "").length <= SPECTRUM_LENGTH, `Spectrum is for titles and short labels (${SPECTRUM_LENGTH} characters at most).`);
  },
  link: (e) => need(e.value && e.value.length <= 2_000 && LINK.test(e.value), "A link needs an http(s), mailto or draft:// address."),
  link_note: (e) => need(ID.test(e.value ?? ""), "link_note needs the target note's ID in value."),
  bold() {}, italic() {}, underline() {}, strike() {}, code() {}, unlink() {}, delete_block() {}, delete_document() {},
  move_block: (e) => { target(e, "other block's ID"); need(e.target !== e.blockId, "move_block needs a different target block ID."); },
  create_document: (e) => { need(e.expectedText?.trim() || e.text, "create_document needs a title or Markdown text."); need(bytes(e.text) <= 100_000 && (e.expectedText ?? "").length <= 300, "The new note is too large."); folderField(e); spaceField(e); },
  rename_document: (e) => need(oneLine(e.expectedText, 300), "rename_document needs a one-line title."),
  move_document: (e) => { folderField(e); spaceField(e); need(e.value !== undefined || e.target !== undefined, "move_document needs a folder (or \"unsorted\") or a Space."); },
  create_folder: (e) => { checkFolderName(e.expectedText); need(e.value === undefined || ID.test(e.value), "Invalid parent folder ID."); spaceField(e); },
  rename_folder: (e) => { checkFolderName(e.expectedText); },
  create_style: (e) => need(oneLine(e.expectedText, 80), "create_style needs a one-line name."),
  collection_create: (e) => need(e.text?.trim() && e.text.length <= 120, "A new collection needs a name of 1–120 characters."),
  add_tag: (e) => need(TAG.test(e.value ?? ""), `${e.action} needs a tag like #reading (letters, numbers, _, - or /).`), remove_tag: (e) => RULES.add_tag(e),
  task_due: (e) => need(e.value === "none" || isDay(e.value ?? ""), "task_due needs a date as YYYY-MM-DD, or none."),
  image_caption: (e) => need(typeof e.text === "string" && e.text.length <= 1_000 && !e.text.includes("\n"), `${e.action} needs one line of text (empty clears it).`), image_alt: (e) => RULES.image_caption(e),
  insert_image: (e) => { need(e.value && (/^(\/|[A-Za-z]:\\)/.test(e.value) || ASSET.test(e.value)) && e.value.length <= 1_024, `${e.action} needs the file's full path in value.`); need((e.text ?? "").length <= 1_000, "Alt text or caption is limited to 1,000 characters."); },
  insert_file: (e) => RULES.insert_image(e),
};
const TABLE_RULE = (e) => { target(e, "row or cell ID"); if (e.action.startsWith("table_move")) anchor(e, "row or cell ID"); need((e.text ?? "").length <= 20_000 && !e.text?.includes("\n"), "Table text must be one line under 20,000 characters."); };
const COLLECTION_RULE = (e) => { need(bytes(e.value) <= 20_000 && (e.text ?? "").length <= 2_000, "A collection edit is limited to 20 KB."); if (!["collection_add_item", "collection_add_field", "collection_add_view"].includes(e.action)) target(e, "item, field or view ID"); };

export function validateEdit(e) {
  need(isObject(e) && ["action", "blockId"].every((k) => typeof e[k] === "string") && ["value", "text", "expectedText", "target", "position"].every((k) => e[k] === undefined || typeof e[k] === "string"), "Each edit needs action and block_id, and every field is text.");
  need(ID.test(e.blockId), "Invalid block ID.");
  need(e.position === undefined || ["before", "after"].includes(e.position), "position must be before or after.");
  if (Object.hasOwn(CHOICES, e.action)) { need(CHOICES[e.action].includes(e.value), `${e.action} needs one of: ${CHOICES[e.action].join(", ")}.`); return; }
  if (PHRASE.has(e.action)) need(e.text && e.text.length <= 1_000, "An inline format edit needs the exact text to format.");
  const rule = TABLE_ACTIONS.has(e.action) ? TABLE_RULE : COLLECTION_ACTIONS.has(e.action) ? COLLECTION_RULE : Object.hasOwn(RULES, e.action) ? RULES[e.action] : null;
  need(rule, `Unknown edit action: ${e.action}.`);
  rule(e);
}

/* ---------- Proposals ---------- */

function validatePart({ documentId, expectedRevision, edits }) {
  need(Array.isArray(edits) && edits.length >= 1 && edits.length <= 100, "Provide 1–100 edits.");
  need(ID.test(documentId ?? "") && REVISION.test(expectedRevision ?? ""), "Invalid document ID or revision.");
  edits.forEach(validateEdit);
  const [first] = edits, some = (set) => edits.some((e) => set.has(e.action));
  need(edits.length === 1 || !some(STANDALONE), "Creating, renaming or moving a note, whole-note replacement and document style must each be their own proposal.");
  const onDocument = (STANDALONE.has(first.action) && first.action !== "create_style") || first.action === "append";
  need(!onDocument || first.blockId === documentId, `${first.action} must target the document ID ("new" for create_document).`);
  need((documentId === "new") === ["create_document", "create_folder"].includes(first.action), "Only create_document and create_folder use the document ID \"new\".");
  need(!some(COLLECTION_ACTIONS) || edits.every((e) => COLLECTION_ACTIONS.has(e.action)), "Collection changes must be their own proposal.");
}

/** Everything a stored proposal must still satisfy when it is applied. */
export function validateProposal(p) {
  need(isObject(p) && /^request_[A-Za-z0-9_-]{1,64}$/.test(p.id ?? ""), "Invalid request ID.");
  need(typeof p.instruction === "string" && p.instruction && p.instruction.length <= 2_000, "Provide a short description of the proposed change.");
  if (!p.parts) { validatePart(p); return p; }
  need(Array.isArray(p.parts) && p.parts.length >= 2 && p.parts.length <= 20, "A multi-note proposal covers 2–20 notes.");
  need(new Set(p.parts.map((x) => x?.documentId)).size === p.parts.length, "Each note may appear once; put all its edits in one part.");
  p.parts.forEach(validatePart);
  const edits = p.parts.flatMap((x) => x.edits);
  need(edits.length <= 300, "A multi-note proposal has at most 300 edits.");
  need(!edits.some((e) => FILE_ACTIONS.has(e.action)), "Inserting files goes in a single-note proposal.");
  need(!edits.some((e) => COLLECTION_ACTIONS.has(e.action)), "Collection changes go in a single-note proposal of their own.");
  need(!edits.some((e) => DOCUMENT_ACTIONS.has(e.action)), "Creating, renaming, moving or deleting notes must be its own proposal.");
  return p;
}

export const makeProposal = (fields) => validateProposal({ id: newId("request_"), documentTitle: "", expectedRevision: "", edits: [], ...fields, createdAt: nowMs(), status: "pending" });
export const allEdits = (p) => [...(p.edits ?? []), ...(p.parts ?? []).flatMap((x) => x.edits)];
export const isDestructive = (p) => allEdits(p).some((e) => DESTRUCTIVE.has(e.action));
export const changesLibrary = (p) => !p.parts && DOCUMENT_ACTIONS.has(p.edits[0]?.action);

/** What a client may do. A client the user has not set anything for may read and propose. */
export const permissionOf = (settings, client) => ({ read: true, propose: true, destructive: false, ...(Object.hasOwn(settings.agentPermissions ?? {}, client) ? settings.agentPermissions[client] : {}) });
export const allowed = (permission, what) => (what === "destructive" ? permission.propose && permission.destructive : permission[what]) === true;

/* ---------- Folders ---------- */

const spaceOf = (lib, f) => f.spaceId ?? lib.spaces[0]?.id;
export const foldersIn = (lib, space) => lib.folders.filter((f) => spaceOf(lib, f) === space);
export const fullPath = (lib, id, space) => [lib.spaces.find((s) => s.id === space)?.name ?? "", ...folderPath(lib, id).map((f) => f.name)].join(" › ");
/** A sibling with this name (ignoring case) is refused. */
export function checkFolder(lib, { name, parent, space, except }) {
  const n = checkFolderName(name), all = foldersIn(lib, space);
  need(lib.spaces.some((s) => s.id === space), "That Space doesn't exist.");
  need(!parent || all.some((f) => f.id === parent), "The parent folder doesn't exist in that Space.");
  need(!all.some((f) => f.id !== except && (f.parentId ?? null) === (parent ?? null) && f.name.toLowerCase() === n.toLowerCase()), `“${fullPath(lib, parent, space)} › ${n}” already exists.`);
  return n;
}
