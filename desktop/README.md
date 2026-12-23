# Draft for Linux and Windows

Local-first notes, made to look and work like [Draft for macOS](https://github.com/Mixiee3/draft) and to use the same vault files. AGPL-3.0.

## Run

| Command | What it does |
| --- | --- |
| `cd desktop && npm install` | Fetches the build tools |
| `npm start` | Builds the page and starts the app with the system's `electron43` |
| `npm test`, `npm run coverage` | Tests of the core and the editor commands |
| `npm run e2e` | Drives the real app on throwaway vaults. `ELECTRON=$PWD/release/linux-unpacked/draft npm run e2e` tests the packaged app |
| `npm run dist` | Makes `release/Draft-Installer-<version>.AppImage` and `release/linux-unpacked` |
| `npm run test:installer` | Installs, updates and removes that AppImage in a throwaway home folder |
| `npm run dist:win` | Makes `release/Draft-Setup-<version>.exe` |
| `npm run install:user` | Installs the packaged app into `~/.local` with a launcher entry (`-- --remove` undoes it) |

Notes are in `~/.local/share/Draft/Vault` (`$XDG_DATA_HOME` is respected). For experiments use another folder: `DRAFT_DATA_DIR=/tmp/try DRAFT_PROFILE_DIR=/tmp/try-profile npm start`.

## How it is built

- `src/core/` reads and writes the vault: plain JavaScript without Electron or a page, checked against the Mac app's own vault fixtures. The format is described in [docs/FORMAT.md](../docs/FORMAT.md).
- `src/editor/` is the ProseMirror editor. `adapter.js` converts between Draft's JSON and the editor and keeps anything it does not know exactly as it was.
- `src/ui/` is the window, drawn with Preact. `actions/` changes state, `store.js` holds it.
- `electron/` is the only part that touches the system: files, dialogs, printing and the window. The page is sandboxed and can only call the functions listed in `preload.cjs`.

Rules that must hold: writes are atomic, a vault from a newer version opens read-only, and a file another program changed is kept as a copy before it is replaced.

- `tools/` holds two programs that run without the window: `draft-sync.mjs` (the companion for a Mac) and `draft-mcp.mjs` (the server for agents). `build.mjs` bundles both into `dist/`.

## Sync between computers

Draft has no server. It puts encrypted files into a folder that another tool keeps the same on your computers, such as [Syncthing](https://syncthing.net), Dropbox or Nextcloud.

1. Make an empty folder for this and share it between the computers with that tool. Do not use the vault folder itself.
2. On Linux open Settings › Sync, choose the folder and turn sync on. Copy the sync key.
3. On another Linux computer do the same and enter the key.
4. On a Mac, Draft has no sync of its own yet, so a small companion does it. Save it with "Save Companion…" in Settings › Sync, copy it to the Mac, install Node 20 or newer, quit Draft and run:

   ```
   node draft-sync.mjs start ~/Sync/Draft <key>
   node draft-sync.mjs watch
   ```

   `start` first copies the Mac's vault to "… before sync <time>". While Draft is open on the Mac the companion only sends; changes from other computers go in after you quit Draft.

Different blocks edited on two computers are combined. If one block was changed on both, the newer text stays and both versions are in the document's history. Sync stops and asks before it deletes many notes at once.

The companion has been tested on Linux only, not on a real Mac.

## Agents

Settings › Agents shows the command that connects Claude Code, Codex or another MCP client. An agent can read notes and propose changes. Draft shows each proposal with the lines it would change, and applies it only after you press Apply; Undo takes it back. Deleting, replacing and moving need the Destructive permission, which is off at first. Proposals and the list of what agents did are in the vault's `agent-requests` folder, in the Mac app's format.

## Installer

The AppImage is the installer. Started by a double-click (it has to be marked as executable first), it opens a window that copies Draft to `~/.local/opt/draft` and adds it to the app launcher, without a password. Started again with a newer version, it updates. "Uninstall Draft…" is in the launcher entry's own menu. Notes are never touched. There are no automatic updates.

A new copy is written next to the old one and swapped in at the end, so a failure leaves the old version working. On systems that refuse Chromium's sandbox to apps installed without root (Ubuntu since 24.04), `draft-launch` starts Draft without that sandbox.

## Windows

`npm run dist:win` makes a normal setup program, for the current user, with the Windows build of the Assistant's engine. It is not signed, so Windows warns about an unknown publisher. The vault is in `%APPDATA%\Draft\Vault`.

Checked under Wine: setup, and the unit tests of the vault, sync, agents, editor and exports as Windows code. The window does not start under Wine, so `.github/workflows/desktop.yml` installs the setup program on a real Windows and drives the app there. The engine needs Microsoft's Visual C++ runtime; Draft says so when it is missing.

## Assistant

Ctrl+J opens it. It answers questions about a selection, the open note or the whole Space, and can summarize, rewrite, shorten, expand or outline. Results go into a note only after you see the change and press Insert or Replace.

It runs LFM2.5, the same models as Draft for Mac, with llama.cpp on this computer (on the graphics card through Vulkan when there is one). The model is downloaded once, after you press Download, into `~/.local/share/Draft/Models`. The small model is good in English and poor in some other languages, Czech among them. OpenAI with your own key is optional; you see the exact text before each request.

`npm run dist` fetches the llama.cpp server (a pinned release, checked against its SHA-256) into `vendor/engine` and packs it with the app. `npm run engine` fetches it alone, for running from source.

## Spelling

Czech and English dictionaries come with Draft (`assets/dictionaries`), and nothing is fetched at start. On Windows, correct Czech words can still be marked as wrong. Settings › Editor has the other languages; those are downloaded from Google after you agree.

## Languages

Draft is shown in Czech or German when the system is, otherwise in English. The build finds every text in the page's code and translates it (`scripts/i18n`), mostly with the Mac app's own translations. A text only this app has goes into `scripts/i18n/desktop.tsv`; `npm test` lists the ones that are missing. What people write is never translated.

## Recovery

Settings › Recovery checks the vault for damaged or missing files, repairs what it safely can and undoes a repair. Every file a repair changes is first copied to the vault's `backups` folder. It also makes a backup archive: one `.zip` with a checksum for every file, in the Mac app's layout. When a vault cannot be opened, the start screen offers the same check.

## Same as on the Mac

What is still different is listed in [docs/PLATFORMS.md](../docs/PLATFORMS.md), together with the rule for changing both apps at once.

Do not open one vault folder in two apps at the same time, and do not put the vault into a synced folder. Use sync instead.
