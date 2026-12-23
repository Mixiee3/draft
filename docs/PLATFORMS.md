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
| Texts in Czech and German | `Localization/Localizable.xcstrings` | the same file, plus `desktop/scripts/i18n/desktop.tsv` for texts only this app has |
| Version comparison | `VersionDiff.swift` | `versiondiff.js`, `desktop/src/ui/versions.jsx` |
| Editor commands and shortcuts | the app's menus | `desktop/src/editor/commands.js`, `desktop/src/ui/shortcuts.js`, `shortcutlist.js` |

## Not the same yet

IDs are those of FEATURE_PARITY.md. This list comes from comparing the Mac app's menus, texts and that file with the code in `desktop/`. It was not made by using both apps side by side, so smaller differences may be missing from it.

### In the Mac app, missing in `desktop/`

| ID | What | Next step |
|---|---|---|
| J6 | Dictation to the Assistant | The Mac uses Apple's speech recognition. Here it needs a speech model of its own (whisper.cpp), a separate download |
| K4 | Events from the system's calendar; reminders while Draft is closed | There is no common calendar on Linux and Windows. What came due while Draft was closed is shown at the next start |
| R4 | Signed updates | An update is compared with the checksum on GitHub. A signing key would also protect against a taken-over GitHub account |
| E22 | Czech spelling on Windows: correct Czech words were marked as wrong on the test machine, where Windows had English only | Find out why the Czech dictionary that comes with Draft is not used there |

### In `desktop/`, missing in the Mac app

| ID | What | Next step |
|---|---|---|
| Y2 | Encrypted sync through a shared folder | Port to Swift. Until then `draft-sync.mjs` runs beside the Mac app |

### Different on purpose

| What | Why |
|---|---|
| Ctrl instead of ⌘, Alt instead of ⌥ | The habit on each system |
| Present on a second display, only on Windows and X11 | Wayland does not let an app choose the display; there the slides open on the display of the window or where the system puts them |
| Reading aloud | The system's own voices; many Linux systems have none until speech-dispatcher and a voice are installed |
| Fonts | Apple's fonts may not be shipped; Inter, Source Serif, Nunito and JetBrains Mono stand in |
| A repair reloads the window in `desktop/` | Its page holds the library in memory |
