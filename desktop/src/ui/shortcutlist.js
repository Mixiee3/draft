// Every shortcut and typing trigger, for the Keyboard Shortcuts sheet.
import { COMMANDS, keyLabel } from "../editor/commands.js";

const APP = [
  ["File", "New document", "Ctrl+N"], ["File", "New from template", "Ctrl+Alt+N"], ["File", "New folder", "Ctrl+Shift+N"], ["File", "Import notes", "Ctrl+Shift+I"], ["File", "Quick Open", "Ctrl+O"], ["File", "Today’s daily note", "Ctrl+Shift+D"], ["File", "Close tab", "Ctrl+W"], ["File", "Print", "Ctrl+P"], ["File", "Save a version", "Ctrl+Alt+S"], ["File", "Version History", "Ctrl+Alt+Y"], ["File", "Quit", "Ctrl+Q"],
  ["File", "Export as Markdown", "Ctrl+Shift+E"], ["Go", "Calendar / Tasks", "Ctrl+Alt+Shift+1 / 2"], ["Go", "Previous / next daily note", "Ctrl+Alt+Shift+← / →"],
  ["View", "Gallery / Grid / List", "Ctrl+Shift+1 / 2 / 3"], ["View", "Menu", "F10"], ["View", "Help", "F1"], ["Edit", "Next / previous match", "F3 / Shift+F3"],
  ["Go", "Back / Forward", "Ctrl+[ / Ctrl+]"], ["Go", "Next / previous tab", "Ctrl+Tab / Ctrl+Shift+Tab"], ["Go", "Assistant", "Ctrl+J"], ["Go", "Settings", "Ctrl+,"],
  ["View", "Present", "Ctrl+Alt+P"], ["View", "Focus mode", "Ctrl+Shift+F"], ["View", "Sidebar", "Ctrl+\\"], ["View", "Style panel", "Ctrl+Shift+S"], ["View", "Full screen", "F11"], ["View", "Keyboard Shortcuts", "Ctrl+/"],
  ["Edit", "Undo / Redo", "Ctrl+Z / Ctrl+Shift+Z"], ["Edit", "Find and replace", "Ctrl+F"], ["Edit", "Select block, then more with Shift+↑ ↓", "Esc"], ["Edit", "Check task, open toggle", "Ctrl+Enter"],
  ["Table", "Move row up / down", "Ctrl+Alt+Shift+↑ / ↓"], ["Table", "Move column left / right", "Ctrl+Alt+Shift+← / →"], ["Table", "Add row below", "Ctrl+Alt+↓"], ["Table", "Add column after", "Ctrl+Alt+→"], ["Table", "Next cell", "Tab"],
  ["Typing", "Insert a block", "/"], ["Typing", "Link to a document", "[["], ["Typing", "Date", "@"], ["Typing", "Tag", "#word"], ["Typing", "Title … Strong", "# … ####"], ["Typing", "Checklist", "[] "], ["Typing", "Quote / toggle", "> / + "],
];
export const SHORTCUT_LIST = [
  ...APP.map(([group, title, keys]) => ({ group, title, keys })),
  ...COMMANDS.filter((c) => c.key).map((c) => ({ group: c.group, title: c.title.replace("…", ""), keys: keyLabel(c.key) })),
];
