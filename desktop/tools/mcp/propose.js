// What an agent can propose. Every tool only builds a proposal; Draft changes notes after the user applied it.
import { checkFile } from "../../src/core/agents/files.js";
import { checkFolder, DOCUMENT_ACTIONS, FILE_ACTIONS, makeProposal, parseStyle, refuse } from "../../src/core/agents/edits.js";
import { libraryRevision, revisionOf } from "../../src/core/agents/store.js";
import { today } from "../../src/core/days.js";
import { changeNote } from "../../src/editor/agentedits.js";
import { openNote, readable, spaceId } from "./read.js";

const STAND_IN = `${"0".repeat(16)}.png`; // for a file that is copied only when the user applies
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const day = (lib) => today(new Date(), lib.settings.dayStartHour);

async function noteAt(at, id, revision) {
  const doc = await openNote(at, id);
  return revisionOf(doc) === revision ? doc : refuse(`“${doc.title || "Untitled"}” changed, or expected_revision is wrong. Read it again before proposing.`);
}
async function toEdit(lib, doc, raw) {
  const { action, block_id: blockId, expected_text: expectedText, ...rest } = raw;
  if (DOCUMENT_ACTIONS.has(action)) refuse(`Use the create, rename, move or delete tools for ${action}.`);
  if (action === "link_note" && (raw.value === doc.id || !readable(lib, raw.value ?? ""))) refuse("link_note needs the ID of another note in value.");
  // Checked now and again when it is applied: a file that was swapped in between fails.
  const sha256 = FILE_ACTIONS.has(action) ? (await checkFile(raw.value, action)).sha256 : expectedText;
  return clean({ action, blockId, ...rest, expectedText: sha256 });
}
/** The edits of one note, tried out on a copy, so an agent hears about a mistake at once. */
async function part(at, { document_id, expected_revision, edits: raw }) {
  const doc = await noteAt(at, document_id, expected_revision), edits = [];
  for (const e of raw) edits.push(await toEdit(at.lib, doc, e));
  makeProposal({ documentId: doc.id, instruction: "check", expectedRevision: expected_revision, edits });
  changeNote(doc, edits.map((e) => (FILE_ACTIONS.has(e.action) ? { ...e, value: STAND_IN } : e)), { today: day(at.lib), userStyles: at.lib.userStyles });
  return { documentId: doc.id, documentTitle: doc.title, expectedRevision: expected_revision, edits };
}
/** A proposal of one edit that changes the library, not a note's text. */
const single = (documentId, documentTitle, expectedRevision, instruction, edit) => makeProposal({ documentId, documentTitle, expectedRevision, instruction, edits: [clean(edit)] });
async function aboutNote(at, a, edit) { const doc = await noteAt(at, a.document_id, a.expected_revision); return single(doc.id, doc.title, a.expected_revision, a.instruction, { blockId: doc.id, ...edit }); }
function checkPlace(lib, folder, space) {
  const id = spaceId(lib, space);
  if (folder !== undefined && folder !== "unsorted" && !lib.folders.some((f) => f.id === folder && (f.spaceId ?? lib.spaces[0]?.id) === id)) refuse("There is no such folder in that Space.");
}

export const PROPOSE = {
  draft_propose_note_edits: async (at, a) => makeProposal({ ...(await part(at, a)), instruction: a.instruction }),
  draft_propose_multi_note_edits: async (at, a) => {
    const parts = [];
    for (const n of a.notes) parts.push(await part(at, n));
    if (parts.some((p) => (at.lib.docs[p.documentId].spaceId ?? at.lib.spaces[0]?.id) !== at.lib.space.id)) refuse("All notes in one proposal must be in the open Space.");
    return makeProposal({ documentId: "multi", documentTitle: `${parts.length} notes`, instruction: a.instruction, parts });
  },
  draft_propose_create_document: ({ lib }, a) => {
    checkPlace(lib, a.folder_id, a.space_id);
    return single("new", a.title, libraryRevision(lib), a.instruction, { action: "create_document", blockId: "new", value: a.folder_id, text: a.markdown, expectedText: a.title, target: a.space_id });
  },
  draft_propose_rename_document: (at, a) => aboutNote(at, a, { action: "rename_document", expectedText: a.title }),
  draft_propose_move_document: (at, a) => { checkPlace(at.lib, a.folder_id, a.space_id ?? readable(at.lib, a.document_id).spaceId); return aboutNote(at, a, { action: "move_document", value: a.folder_id, target: a.space_id }); },
  draft_propose_delete_document: (at, a) => aboutNote(at, a, { action: "delete_document" }),
  draft_propose_create_folder: ({ lib }, a) => {
    const space = spaceId(lib, a.space_id), name = checkFolder(lib, { name: a.name, parent: a.parent_folder_id, space });
    return single("new", name, libraryRevision(lib), a.instruction, { action: "create_folder", blockId: "new", value: a.parent_folder_id, expectedText: name, target: space });
  },
  draft_propose_rename_folder: ({ lib }, a) => {
    const f = lib.folders.find((x) => x.id === a.folder_id) ?? refuse(`There is no folder ${a.folder_id}.`);
    const name = checkFolder(lib, { name: a.name, parent: f.parentId, space: f.spaceId ?? lib.spaces[0]?.id, except: f.id });
    return single(f.id, f.name, libraryRevision(lib), a.instruction, { action: "rename_folder", blockId: f.id, expectedText: name });
  },
  draft_propose_create_style: async (at, a) => {
    parseStyle(a.style, at.lib.userStyles);
    const edit = { action: "create_style", value: a.style, expectedText: a.name };
    return a.document_id === undefined ? single("none", a.name, libraryRevision(at.lib), a.instruction, { ...edit, blockId: "none" }) : aboutNote(at, a, edit);
  },
  draft_propose_daily_append: async (at, a) => {
    const date = day(at.lib), meta = Object.values(at.lib.docs).find((m) => m.dailyDate === date && m.deletedAt == null && (m.spaceId ?? at.lib.spaces[0]?.id) === at.lib.space.id);
    if (!meta) refuse(`Today's daily note (${date}) doesn't exist yet. Ask the user to open Today in Draft, or propose a new note.`);
    return aboutNote(at, { ...a, document_id: meta.id, expected_revision: revisionOf(await at.store.doc(meta.id)) }, { action: "append", text: a.markdown });
  },
};
