# Architecture

How SSH Config Editor works as of v0.1.3. For local setup and tests, see [development.md](development.md). For builds and releases, see [releasing.md](releasing.md).

## Principles and scope

1. **Never lose content.** Only lines the user edited may change. Comments, order, spacing, unknown options and line endings stay as they were.
2. **The file is the only source of truth.** No separate database and no metadata comments written into the config.
3. **Show before saving.** Every save starts from a diff and creates a backup.
4. **Local only.** No telemetry, accounts or cloud sync.

Out of scope: built-in terminal, SFTP, private key handling, cloud sync, and editing `sshd_config` or remote files.

## Overview

```text
React interface (src/App.tsx, src/features/*)
  host list | host form | raw editor | check | backups | diff and save
        |
Zustand store (src/editor/store.ts)
  open files, shared undo/redo, conflict tracking, save guards
        |
Config engine (src/core/config/*, pure TypeScript, no Tauri imports)
  parse -> lines and blocks -> edit operations -> text
        |
Typed Tauri bridge (src/lib/tauri.ts)
        |
Rust backend (src-tauri/src/*)
  open/save with conflict check | backups | Include follower | ssh -G | key files | open .ssh
        |
~/.ssh/config and included files
```

## Folder layout

```text
src/
  App.tsx                window layout, header actions, shortcuts, dialogs
  editor/store.ts        Zustand state, undo/redo history, disk polling, error messages
  components/            Button, Dialog, Notice
  core/config/           lossless parser, document model, edits, order & validation rules
  features/
    hosts/               host list, search, host/Match form, port forwards, key picker
    raw/                 CodeMirror 6 raw text view
    check/               ssh -G dialog and Match exec consent prompt
    save/                diff dialog, outside-change notice, close guard
    backups/             backup list and restore dialog
  lib/tauri.ts           the only frontend module that calls @tauri-apps/api
src-tauri/
  src/
    lib.rs               Tauri builder, plugin setup, command handler registration
    commands.rs          all commands exposed to the webview
    store/               safe open/save, atomic replace, backups, error enum
    includes.rs          Include traversal with cycle and depth protection
    check.rs             ssh -G runner and Match exec scanner
    key_files.rs         IdentityFile path formatting and existence check
  capabilities/          window permissions (minimal)
tests/
  fixtures/              sample SSH configs (preserved line endings via .gitattributes)
  core/                  fixture round-trip and ssh-config / OpenSSH cross-check tests
scripts/notices.mjs      generates THIRD-PARTY-NOTICES.txt from npm and Cargo metadata
docs/                    architecture, development, releasing, and archived PLAN.md
```

## Lossless config model (`src/core/config`)

A document is stored as a flat array of `Line` objects, and `Block[]` is derived from it after every edit so the two cannot disagree:

- `Line`: `id` (preserved when editing a line), `raw` (exact text without line ending), `eol` (`"\n" | "\r\n" | ""`), `kind` (`"blank" | "comment" | "directive" | "invalid"`), optional `keyword` (original casing), optional `value` (`{ start, end }` inside `raw`), and optional `problem` (`"missing-keyword" | "missing-value" | "unbalanced-quotes"`).
- `Block`: `id` (header line id, or `"global"`), `kind` (`"global" | "host" | "match"`), `leading` (comments directly above the header at the same indentation), optional `header`, and `body`.

`stringifyConfig` joins `raw + eol` for every line, so an unedited document round-trips byte-for-byte.

### Syntax and editing rules

- Accepts `Key value`, `Key=value` and `Key = value`, including quoted values.
- Keeps repeated options such as `IdentityFile` and `LocalForward` as separate entries.
- `ProxyCommand`, `RemoteCommand` and `LocalCommand` take the rest of the line without stripping `#`.
- `invalid` lines stay in the file and are flagged in the UI until the user removes or fixes them.
- Leading comments directly above a block at the same indentation move, duplicate and delete with it. Comments separated by a blank line stay put.
- Non-UTF-8 files open read-only with an explanation so saving cannot lose bytes.
- UTF-8 byte order marks are preserved if present, with a warning (OpenSSH rejects them).
- New lines copy the block's indentation and the file's main line ending.

### Order and validation

OpenSSH uses the first matching value for most options:

- New hosts are inserted above the first catch-all block (`Host *` or `Match all`).
- `order.ts` warns when an earlier line in the same file already sets a non-additive option for every host it covers. Order across separate `Include` files is not judged.
- The app never reorders lines automatically.
- Form validation errors (such as a port outside `1-65535`, an empty host pattern, or a line break in a value) stay in the field, block saving and never enter the document. Warnings (duplicate alias, missing key file, unknown keyword, unknown `ProxyJump` target) allow saving.

## Frontend state and UI

- `src/editor/store.ts` holds all open files (main config first, then included files), one shared undo/redo history (`HISTORY_LIMIT = 200`), per-field typing coalescing (typing in one field is one undo step), and `invalidFields` to block saving while any field is invalid.
- The form view and the CodeMirror 6 raw view share the same document and undo history. `@codemirror/merge` renders the save and conflict diffs.
- Outside changes are noticed by calling `current_hash` every 2 seconds while the window is visible and whenever the window regains focus. Polling avoids filesystem-watcher dependencies and works across symlinks and atomic file replacements.
- Unsaved changes guard window closing via `CloseGuard`.

## Rust backend and security boundary (`src-tauri/src`)

The webview has no general filesystem access (`src-tauri/capabilities/default.json` grants only `core:default` and `core:window:allow-destroy`). `src/lib/tauri.ts` is the sole bridge to Rust. Commands accept opaque `fileId` strings issued by `open_config` rather than arbitrary filesystem paths.

| Command             | Purpose                                                                                            |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `open_config`       | Read the main config and every file reachable through `Include`                                    |
| `open_file`         | Re-read one opened file by `fileId`                                                                |
| `save_config`       | Save a file by `fileId` only if its disk hash still matches `openedHash`                           |
| `list_backups`      | List backups for a `fileId`, newest first                                                          |
| `read_backup`       | Return the text of a backup by `fileId` and `backupId` (restoring is a normal save)                |
| `current_hash`      | Return the SHA-256 hash of what is on disk now                                                     |
| `check_host`        | Run `ssh -G` on unsaved text in a private temp folder                                              |
| `pick_key_file`     | Open a native file picker starting in `~/.ssh`; return the `IdentityFile` value without reading it |
| `missing_key_files` | Report which `IdentityFile` entries do not exist (also checks `.pub`); never reads key contents    |
| `open_ssh_dir`      | Validate `~/.ssh` is an existing directory and open it in the system file manager                  |

### Safe save sequence

1. Follow symlinks so a dotfiles-managed config stays linked.
2. Compare the current SHA-256 hash with `openedHash`; return `conflict` if they differ.
3. Saving identical text is a no-op; read-only and non-UTF-8 files are refused.
4. Store a backup in the app's data folder (outside `~/.ssh` so wide `Include` patterns cannot load backups). The original version before this app's first edit is kept permanently, plus the latest 20; duplicates of the latest backup are skipped.
5. Write and `sync_all` a temporary file in the target folder (mode `0600` on Unix; new `.ssh` folders get `0700`).
6. Re-read the target right before swapping to catch late changes.
7. Swap atomically while preserving permissions: owner/mode on Unix, access control list on Windows via `ReplaceFileW` (retrying up to 10 × 50 ms for sharing violations).

### `Include` handling

- Relative paths resolve from `~/.ssh`, matching OpenSSH. Each file is opened once, up to 16 levels deep, with cycle detection.
- Only `Include` lines on disk are followed; the list refreshes after saves, reloads and window focus.
- Lines with variables, escapes, `~user`, or Unix-style `/...` paths on Windows are reported as skipped instead of guessed.

### Checking with `ssh -G`

- Writes the unsaved text to a private temp directory and runs the first `ssh` (`ssh.exe` on Windows) found on absolute `PATH` entries as `ssh -G -F config -- <host>` with a 5-second timeout and no shell.
- Rejects empty host names, names starting with `-` and names containing whitespace.
- Scans the config and reachable included files for `Match exec` (or unclear `Include` lines) and requires explicit user consent before running commands.

### Opening `~/.ssh`

`open_ssh_dir` checks that `~/.ssh` exists and is a directory (returning `sshDirMissing` otherwise), then launches:

- Windows: `explorer.exe` (resolved via `SystemRoot`) with the uncanonicalized path so `\\?\` prefixes are avoided; exit status is not treated as an error.
- macOS: `/usr/bin/open <dir>`.
- Other Unix: `xdg-open <dir>`, reaped on a background thread so it neither blocks nor leaves a zombie.
