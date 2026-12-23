# One Draft on three systems

Draft for macOS is written in Swift (`Sources/`). Draft for Linux and Windows is one app written in JavaScript (`desktop/`).
They share no code. They share the vault, the behavior and this list.

## The rule

A feature is finished when both apps have it, or when this file says which one does not and why.

1. **Agree on the behavior first.** Give it a row in [FEATURE_PARITY.md](FEATURE_PARITY.md) with an acceptance check. The check is the same for both apps.
2. **Change the format in one place.** New fields go into [FORMAT.md](FORMAT.md) before either app writes them. The other app must keep fields it does not know.
3. **Build it in both**, in one pull request or in two that name each other. The table below shows where things live.
4. **Test it in both**: `swift test` for the Mac; `npm test` and `npm run e2e` in `desktop/` for Linux and Windows.
5. **If only one app gets it**, add a row to "Not the same yet" in the same pull request.

Versions are separate: `v0.11.8` is a Mac release, `linux-v0.1.0` and `windows-v0.1.0` are releases of `desktop/`. Only a Mac release may be marked "Latest" on GitHub, because the website links to that one.

## Where the same thing lives

| What | macOS | Linux and Windows |
|---|---|---|
| Reading and writing the vault | `Sources/DraftCore/` | `desktop/src/core/vault.js`, `migrations.js`, `model.js` |
| Vault Check and repair | `VaultCheck.swift`, `VaultRepair.swift` | `vaultcheck.js`, `vaultrepair.js` |
| Backup archive | `BackupArchive.swift` | `archive.js`, `zip.js` |
| Markdown, import, export | `Markdown.swift`, `Import.swift` | `markdown.js`, `mdparse.js`, `importing.js`, `desktop/src/ui/actions/import.js` |
| Present mode | `Slides.swift` | `slides.js`, `desktop/src/ui/sheets.jsx` |
| Editor commands and shortcuts | the app's menus | `desktop/src/editor/commands.js`, `desktop/src/ui/shortcuts.js`, `shortcutlist.js` |

## Not the same yet

IDs are those of FEATURE_PARITY.md. This list comes from comparing the Mac app's menus, texts and that file with the code in `desktop/`. It was not made by using both apps side by side, so smaller differences may be missing from it.

### In the Mac app, missing in `desktop/`

| ID | What | Next step |
|---|---|---|
| DS13 | Attachment browser and backup browser | Next round. Unused files can already be moved out through Vault Check |
| DS14, H8 | Safe Mode, crash card, local log | Next round. A vault that cannot be opened already offers Vault Check |
| T4 | Renaming, duplicating and deleting saved styles | Next round |
| Y3 | Choosing the vault's folder in the app | Next round; today only with `DRAFT_DATA_DIR` |
| E24 | Opening `draft://` links from other programs | Next round; links inside Draft work |
| W2, R5 | Tour and What's New | Later; the welcome screen exists |
| R6, R7, R8 | Help center, Report a Problem, Privacy page | Later |
| R3, R4 | Updates that install themselves, channels | Later; `desktop/` can only tell that a newer version exists |
| A5 | Fetching link previews | Later; previews made on a Mac are kept |
| J6 | Assistant in its own window, dictation, reading aloud | Later |
| E22 | Czech spelling on Windows: correct Czech words were marked as wrong on the test machine, where Windows had English only | Find out why the Czech dictionary that comes with Draft is not used there |
| I1 | Czech and German texts | Later; only English today |
| K4 | Calendar events and reminders while Draft is closed | Later; `desktop/` reminds only while it is open |

### In `desktop/`, missing in the Mac app

| ID | What | Next step |
|---|---|---|
| Y2 | Encrypted sync through a shared folder | Port to Swift. Until then `draft-sync.mjs` runs beside the Mac app |

### Different on purpose

| What | Why |
|---|---|
| Ctrl instead of ⌘, Alt instead of ⌥ | The habit on each system |
| Fonts | Apple's fonts may not be shipped; Inter, Source Serif, Nunito and JetBrains Mono stand in |
| A repair reloads the window in `desktop/` | Its page holds the library in memory |
