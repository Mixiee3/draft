// Installs the packaged app for the current user, like the installer window does.
// `node scripts/install-user.mjs --remove` takes it away again. Notes are never touched.
import { install, places, uninstall } from "../electron/install.mjs";

try {
  if (process.argv.includes("--remove")) { await uninstall(); console.log("Draft was removed. Your notes stay in", places().vault); }
  else { await install({ source: "release/linux-unpacked" }); console.log("Installed. Start Draft from your app launcher."); }
} catch (e) { console.error(e.message); process.exitCode = 1; }
