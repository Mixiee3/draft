// The context menus documents and folders share between the library, the sidebar and panels.
import { childFolders } from "../core/library.js";
import { getState, setState } from "./store.js";
import * as A from "./actions/library.js";
import { exportMarkdown } from "./actions/export.js";
import { openDoc, openView } from "./actions/tabs.js";

export const FOLDER_COLORS = ["#5b6cf0", "#2f9bd8", "#2fae8c", "#5da24b", "#e0a42e", "#e07b3a", "#d9534f", "#e0558f", "#9b6cf0", "#8a8d94"];

export function moveItems(docId) {
  const { library } = getState(), current = library.docs[docId]?.folderId ?? null;
  const rows = (parent, depth) => childFolders(library, parent).flatMap((f) => [{ label: `${"\u2003".repeat(depth)}${f.name}`, icon: "folder", checked: current === f.id, run: () => A.moveDoc(docId, f.id) }, ...rows(f.id, depth + 1)]);
  return [{ label: "Unsorted", icon: "inbox", checked: !current, run: () => A.moveDoc(docId, null) }, ...rows(null, 0), "-", { label: "New Folder…", icon: "folderPlus", run: () => A.createFolder(null, docId) }];
}

export function docMenu(id) {
  const meta = getState().library.docs[id];
  if (!meta) return [];
  if (meta.deletedAt != null) return [{ label: "Restore", icon: "restore", run: () => A.restoreDoc(id) }, "-", { label: "Delete Permanently…", icon: "trash", danger: true, run: () => A.deleteForever(id) }];
  return [
    { label: "Open", icon: "doc", run: () => openDoc(id) }, { label: "Open in New Tab", icon: "docPlus", run: () => openDoc(id, null, { background: true }) }, "-",
    { label: meta.starred ? "Remove Star" : "Star", icon: meta.starred ? "unstar" : "star", run: () => A.toggleStar(id) }, { label: "Duplicate", icon: "copy", run: () => A.duplicateDoc(id) },
    { label: "Move to", icon: "move", items: moveItems(id) }, { label: "Version History…", icon: "history", run: () => setState({ overlay: { kind: "history", docId: id } }) },
    { label: "Export as Markdown…", icon: "markdown", run: () => exportMarkdown([id], meta.title) }, "-", { label: "Move to Recently Deleted", icon: "trash", danger: true, run: () => A.trashDoc(id) },
  ];
}

export function folderMenu(folder) {
  return [
    { label: "Open", icon: "folderOpen", run: () => openView({ kind: "folder", folderId: folder.id }) }, { label: "New Document", icon: "docPlus", run: () => A.createDoc({ folderId: folder.id }) },
    { label: "New Subfolder…", icon: "folderPlus", run: () => A.createFolder(folder.id) }, "-", { label: "Rename…", icon: "pencil", run: () => A.renameFolder(folder.id) },
    { label: "Color", icon: "palette", swatches: FOLDER_COLORS, value: folder.color, pick: (c) => A.colorFolder(folder.id, c) }, "-", { label: "Delete Folder…", icon: "trash", danger: true, run: () => A.deleteFolder(folder.id) },
  ];
}
