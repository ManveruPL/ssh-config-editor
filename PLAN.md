# SSH Config Editor: implementation plan

Status: M0 to M5 done on 2026-12-28. The app edits hosts in the main config and in included files. Next: M6.

## 1. Goal

A small desktop app for Windows, macOS and Linux that edits `~/.ssh/config` through forms, without damaging anything the user wrote by hand.

### Principles

1. **Never lose content.** Only lines the user edited may change. Comments, order, spacing, unknown options and line endings stay as they were.
2. **The file is the only source of truth.** No separate database and no metadata comments added to the config.
3. **Show before saving.** Every save starts from a diff and creates a backup.
4. **Local only.** No telemetry, accounts or cloud sync.

### Out of scope

Built-in terminal, SFTP, private key handling, cloud sync, and editing `sshd_config` or remote files.

## 2. Decisions

| Area                 | Choice                              | Reason                                             |
| -------------------- | ----------------------------------- | -------------------------------------------------- |
| App shell            | Tauri 2                             | Uses the system web view, so installers stay small |
| Interface            | React 19, TypeScript, Vite          | React chosen by the project owner                  |
| Styling              | Tailwind CSS 4                      |                                                    |
| State                | Zustand                             | Small; enough for one open document with undo      |
| Raw view and diff    | CodeMirror 6, `@codemirror/merge`   | Lighter than Monaco                                |
| Config parser        | Own lossless parser in TypeScript   | See below                                          |
| File access          | Rust commands in the Tauri backend  | The web view gets no general file access           |
| Lint                 | oxlint                              | Chosen by the project owner                        |
| Format               | oxfmt                               | Chosen by the project owner                        |
| Rust lint and format | clippy, rustfmt                     | oxlint and oxfmt do not cover Rust                 |
| Tests                | Vitest, `cargo test`                |                                                    |
| Packages             | pnpm                                | Already installed (12.11.2)                        |
| CI                   | GitHub Actions, self-hosted runners | Chosen by the project owner; see section 8         |

Latest versions on 2026-12-28: React 19.3.1, Vite 8.4.6, TypeScript 7.1.2, Tailwind 4.3.5, Vitest 5.1.2, oxlint 1.99.0, oxfmt 0.84.0, Tauri 2.13.1. oxfmt is still below 1.0, so pin its exact version to avoid surprise reformatting.

### Why not the `ssh-config` npm package

It was the first proposal. Version 5.3.3 was tested against 18 sample configs by parsing each one and writing it back unchanged:

- 15 came back identical, including Windows line endings, `Match`, `Include`, quotes and comments.
- 2 lost trailing spaces.
- 1 failed to parse: a keyword with no value throws, so a user with one bad line could not open their file.

The format is line-based and simple enough for a small parser that keeps every original line. `ssh-config` stays as a development dependency, to cross-check parsed values in tests.

## 3. Architecture

```
React interface
  host list | host form | raw editor | diff and save
        |
Config document (pure TypeScript, no Tauri imports)
  parse -> lines and blocks -> edit operations -> text
        |
Tauri commands (typed)
        |
Rust backend
  read | save with conflict check | backups | ssh -G | key files
        |
~/.ssh/config and included files
```

### Folder layout

```
src/
  core/            parser, document model, edit operations, validation
  features/
    hosts/         list, search, form
    raw/           CodeMirror view
    check/         ssh -G dialog
    save/          diff, conflict dialog
    backups/       list and restore
  lib/tauri.ts     the only file that calls the backend
src-tauri/
  src/             commands, files, backups, ssh check, key files
  capabilities/    permissions for the window
tests/fixtures/    sample configs, anonymised
.github/workflows/build.yml
```

## 4. Config document

### Model

Implemented in `src/core/config`. A document is a flat list of lines, and the blocks are derived from it after every edit, so the two cannot disagree.

```ts
type Line = {
  id: string; // stays the same when the line is edited
  raw: string; // exact text without its line ending
  eol: "\n" | "\r\n" | "";
  kind: "blank" | "comment" | "directive" | "invalid";
  keyword?: string; // as written; compare case-insensitively
  value?: { start: number; end: number }; // position inside raw
  problem?: "missing-keyword" | "missing-value" | "unbalanced-quotes";
};

type Block = {
  id: string; // the header line's id, or "global"
  kind: "global" | "host" | "match";
  leading: Line[]; // comments directly above the header
  header?: Line;
  body: Line[];
};
```

Writing the file joins `raw + eol` for every line. An unedited document is therefore identical by construction. Editing a value replaces only that range inside `raw`.

Values are config syntax. Free text such as a path with spaces goes through `quoteArgument` first. An edit that OpenSSH would read differently, such as an unquoted `#`, throws `ConfigEditError`.

### Rules

- Accept `Key value`, `Key=value` and `Key = value`, with quoted values.
- Keep repeated options such as `IdentityFile` and `LocalForward` as separate entries.
- Keep `invalid` lines and flag them in the interface; never drop them.
- New lines copy the block's indentation and the file's main line ending.
- `ProxyCommand`, `RemoteCommand` and `LocalCommand` take the rest of the line; do not strip `#` from them.
- Comments directly above a `Host` line, at the same indentation, move, duplicate and delete with that host. A comment followed by a blank line, such as a section title, stays where it is.
- A file that is not valid UTF-8 opens read-only with an explanation. Keep a byte order mark if present, but warn about it: OpenSSH rejects the file.

### Edit operations

`setOption`, `addOption`, `removeOption`, `addBlock`, `duplicateBlock`, `deleteBlock`, `addMatch`, `moveBlock`, `shiftBlock`, `renameHost`, `replaceText`, `replaceEditorText`.

Each returns a new document, which gives undo and redo through a history of documents.

### Order matters

OpenSSH uses the first value it finds for most options. So:

- Insert new hosts above the first catch-all block (`Host *` or `Match all`).
- Warn when an earlier line in the same file already sets an option for every host it applies to (`order.ts`). Options that add up, such as `IdentityFile`, are left out. The order across files is not judged.
- Never sort the file automatically. Sorting the list affects the view only.

## 5. Rust backend

| Command                       | Purpose                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------ |
| `open_config`                 | Return text, file id and hash of the main config and of every file it includes |
| `open_file`                   | Read one of those files again                                                  |
| `save_config`                 | Take file id, new text and the hash from opening; refuse if the file changed   |
| `list_backups`, `read_backup` | List backups and return the text of one; restoring it is an ordinary save      |
| `check_host`                  | Run `ssh -G` on the unsaved text                                               |
| `current_hash`                | Hash of what is on disk now, to notice outside changes                         |
| `pick_key_file`               | Native file picker; returns a path and never reads the key                     |
| `missing_key_files`           | Tell which key files do not exist                                              |

The interface passes file ids, not paths, so the web view cannot ask for arbitrary files. It calls these through `src/lib/tauri.ts`.

Opening, saving and backups are implemented in `src-tauri/src/store`. Development builds open the file in `SSH_CONFIG_EDITOR_PATH` when that is set; release builds ignore it.

### Save sequence

1. Resolve symlinks, so a config managed as a dotfile keeps its link.
2. Compare the current hash with the one from opening. If different, return a conflict.
3. Write a backup.
4. Write a temporary file in the same folder and flush it to disk.
5. Compare the content once more, then replace the original in one step, keeping its permissions: owner and mode on macOS and Linux, access list on Windows (`ReplaceFileW`). On Windows, retry for half a second if another program holds the file.
6. Return the new hash.

Saving unchanged text does nothing. Read-only files and files that are not UTF-8 are refused.

If any step fails, the original stays untouched and the interface keeps the unsaved edits.

New files get mode `0600` and a new `.ssh` folder `0700`. On Windows they inherit the user profile's access rules.

### Included files

- Relative paths start at `~/.ssh`, as in OpenSSH. Each file is opened once, up to 16 levels deep.
- Only `Include` lines on disk are followed, so a new one takes effect after saving. The files are looked up again after each save and reload, and when the window gets focus.
- Lines that use variables, escapes or another user's home folder are reported and not followed. On Windows this includes paths that start with `/`: Git's `ssh` reads `/c/x` as `C:\x`, Windows' own does not. For `C:\x` it is the other way round, and the app follows Windows.
- All files share one undo history and one save dialog. Each file is saved, backed up and checked for conflicts on its own.
- `ssh -G` reads included files from disk, so the check says when they have unsaved changes.

### Backups

- Stored in the app's data folder, not `.ssh`, so a wide `Include` pattern cannot load them.
- Keep the first backup of each file permanently, plus the latest 20. Do not add one that equals the latest, so retrying a failed save cannot push out older ones.
- Restoring goes through the same diff and save sequence.

### Checking with `ssh -G`

- Write the unsaved text to a private temporary folder and run the first `ssh` on the `PATH` as `ssh -G -F config -- <host>` in it, with a 5 second limit. Show which `ssh` was used, as Windows can have several.
- Pass arguments directly, never through a shell. Reject host names that start with `-`.
- **`Match exec` runs commands during this check.** If the main file or any included file contains it, ask first and show the command. Also ask when an `Include` cannot be resolved with certainty, for example because it uses a variable.
- `-F` skips the system-wide config, so say in the result that it covers the user's config only.
- If `ssh` is missing, the check says so and the editor keeps working.

### Noticing outside changes

The interface compares hashes every 2 seconds while the window is visible, and when it gets focus. This replaces a file watcher: it also works for linked files and for programs that replace the file, and needs no extra dependency. Without unsaved edits the app offers to reload; with them it offers to compare both versions.

## 6. Interface

One window with two panes.

**Left: hosts.** Search by alias, HostName or user. Catch-all and `Match` blocks have a distinct label. Buttons for add, duplicate and delete.

**Right: selected host.**

- Main fields: Host patterns, HostName, User, Port, IdentityFile (repeatable), ProxyJump.
- "Other options": an editable key and value row for everything else, with suggestions for known keywords.
- Unset fields stay empty and show the default as a hint. Never write a default the user did not enter.

**Top bar.** Form or raw view, undo, redo, unsaved indicator, Save.

**Save dialog.** Diff, warnings, then confirm.

Also required: keyboard access for every action, light and dark themes that follow the system, and a warning before closing with unsaved changes.

### Editing state

The open document, undo history and saved text live in `src/editor/store.ts`. Typing in one field counts as one undo step. A value that cannot be stored stays in its field, blocks saving, and never reaches the document.

### Validation

| Level                    | Examples                                                                           |
| ------------------------ | ---------------------------------------------------------------------------------- |
| Error, blocks form entry | Port outside 1-65535, empty host pattern, line break in a value                    |
| Warning, can still save  | Duplicate alias, missing identity file, unknown keyword, ProxyJump alias not found |

Unknown keywords are only a warning because OpenSSH versions differ.

## 7. Milestones

### M0: Project setup

- Install Rust through rustup and the Visual Studio C++ Build Tools. Rust 1.101.0 is pinned in `rust-toolchain.toml`.
- Run `git init`, scaffold Tauri with React and TypeScript, add Tailwind.
- Configure oxlint, oxfmt (including its Tailwind class sorting), clippy and rustfmt.
- Commit `pnpm-lock.yaml`, `Cargo.lock` and `rust-toolchain.toml`.
- Add `.gitattributes` with `tests/fixtures/** -text`, so Git does not change line endings in samples.

Done when: `pnpm tauri dev` opens a window and `pnpm check` passes.

### M1: Lossless document

- Parser, model, writer and edit operations in `src/core`.
- Fixtures for the 18 cases already tested, plus larger realistic configs.

Done when: every fixture and randomly generated input comes back identical, and each edit changes only its intended lines.

### M2: Safe files

- Open, save, conflict check, backups and restore.

Done when: tests cover an outside change, a failed write, a symlinked config, a read-only file and a missing `.ssh` folder. **The app must not write to a real config before this milestone passes**; use a `SSH_CONFIG_EDITOR_PATH` variable in development builds.

### M3: First usable version

- Host list, search, form, other options, add, duplicate, delete, undo and redo.
- Diff and save dialog.

- Backups dialog, which opens an older version in the editor.
- Warn before closing with unsaved changes.

Done when: a host can be added, edited and deleted on Windows, and `ssh -G` reports the expected values.

### M4: Raw view and checks

- CodeMirror view sharing the same document and undo history.
- `ssh -G` check with the `Match exec` prompt.
- Notice outside changes and offer to reload after outside changes.
- File picker for key files, and a warning when a key file is missing.

Done when: switching views never changes the text, and an outside change is never overwritten silently.

### M5: Advanced config

- Follow `Include` files, with cycle detection, a depth limit and a label showing each host's file.
- `Match` block editing, reordering, order warnings, and forms for LocalForward, RemoteForward and DynamicForward.

Done when: editing a host in an included file changes only that file.

### M6: Release

- Installers: NSIS for Windows, DMG for macOS, AppImage and deb for Linux.
- Icons, README, licence and changelog.
- Code signing if wanted. Unsigned builds trigger security warnings on Windows and macOS.

Done when: a tag produces a draft release, and each installer has been tried on its own system.

The self-hosted build (section 8) can be set up any time after M0.

## 8. Build and CI

### Commands

| Script              | Runs                                                             |
| ------------------- | ---------------------------------------------------------------- |
| `pnpm format`       | `oxfmt`                                                          |
| `pnpm format:check` | `oxfmt --check`                                                  |
| `pnpm lint`         | `oxlint`                                                         |
| `pnpm typecheck`    | `tsc --noEmit`                                                   |
| `pnpm test`         | `vitest run`                                                     |
| `pnpm check:rust`   | `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test` |
| `pnpm check`        | All of the checks above                                          |

### Fast and clean builds

The runner is installed directly on the machine as a service, with Node, pnpm, Rust and system libraries already present. No container is created and no toolchain is installed per run.

|                      | Fast (default)                           | Clean                                  |
| -------------------- | ---------------------------------------- | -------------------------------------- |
| Used for             | Pushes, pull requests, manual runs       | Version tags, or chosen manually       |
| Source               | Pulls changes into the existing checkout | Same, then deletes all untracked files |
| `node_modules`       | Kept and updated                         | Reinstalled from the local pnpm store  |
| Rust `target` folder | Kept, incremental                        | Rebuilt                                |
| Output               | App binary                               | Installers                             |

Both modes run the same checks. If a fast build behaves oddly, run a clean one.

### Workflow outline

```yaml
name: build
on:
  push:
    branches: [main]
    tags: ["v*"]
  pull_request:
  workflow_dispatch:
    inputs:
      mode:
        type: choice
        options: [fast, clean]
        default: fast

permissions:
  contents: read

env:
  CLEAN: ${{ github.ref_type == 'tag' || inputs.mode == 'clean' }}
  CARGO_INCREMENTAL: "1"

jobs:
  build:
    # Never run code from forks on our own machines.
    if: >-
      github.event_name != 'pull_request' ||
      github.event.pull_request.head.repo.full_name == github.repository
    strategy:
      fail-fast: false
      matrix:
        os: [windows, linux, macos]
    runs-on: [self-hosted, "${{ matrix.os }}"]
    timeout-minutes: 45
    defaults:
      run:
        shell: bash
    steps:
      - uses: actions/checkout@<pinned commit>
        with:
          clean: ${{ env.CLEAN }} # false keeps node_modules and target
          persist-credentials: false
      - run: pnpm install --frozen-lockfile
      - run: pnpm check
      - name: Fast build
        if: env.CLEAN != 'true'
        run: pnpm tauri build --no-bundle
      - name: Clean build with installers
        if: env.CLEAN == 'true'
        run: pnpm tauri build
      # Clean mode: upload installers. Tags: a separate job with
      # contents: write creates the draft release.
```

### Runner machines

| System  | Suggested host                                                                     |
| ------- | ---------------------------------------------------------------------------------- |
| Windows | This PC; Git Bash is required for `shell: bash`                                    |
| Linux   | A permanent WSL2 distribution on this PC, or a Linux server                        |
| macOS   | A Mac is required. Without one, use a GitHub-hosted macOS runner for that job only |

Start with Windows and add the others to the matrix as runners become available. A job whose runner does not exist waits in the queue.

### Runner security

- Use a **private repository**. Kept checkouts mean one malicious run could affect later builds.
- If the repository becomes public, run pull requests on GitHub-hosted runners only. The `if` condition above can be edited by a pull request, so also require approval for outside contributors in the repository settings.
- Run the service under a separate, non-administrator account without access to personal SSH keys.
- Expose signing secrets only to the tag release job.

## 9. Tests

| Layer                  | Covers                                                                |
| ---------------------- | --------------------------------------------------------------------- |
| Vitest, `core`         | Unchanged round trip, each edit operation, order rules, random inputs |
| Vitest, comparison     | Parsed values against `ssh-config` and real `ssh -G` output           |
| Vitest, interface      | Form edits, validation, conflict dialog                               |
| `cargo test`           | Save sequence, permissions, backups, symlinks, timeouts               |
| Manual, before release | Install, open, edit, save and restore on each system                  |

Tests always use temporary folders and never the real `~/.ssh`.

## 10. Risks

| Risk                                               | Response                                                                |
| -------------------------------------------------- | ----------------------------------------------------------------------- |
| Damaging a user's config                           | Lossless model, diff, backups, conflict check, M2 before any real write |
| Windows access rules changed on save               | `ReplaceFileW`, with a test comparing the access list before and after  |
| Different web views per system                     | Avoid very new browser features; check each system before release       |
| Git for Windows and Windows OpenSSH both installed | Show which `ssh` is used and allow choosing another                     |
| Old files left in fast builds                      | Releases always use a clean build                                       |

## 11. Open questions

1. Is a Mac available as a runner? Assumed no, so macOS would use a GitHub-hosted runner.
2. Private or public repository? Assumed private.
3. Is code signing wanted for the first release? Assumed no.
4. App name? Working name: SSH Config Editor.

None of these block M0 to M3.
