# AGENTS.md

Guidance for coding agents working in this repository.

## Project overview

SSH Config Editor is a local-only desktop app (Tauri 2, React 19, TypeScript, Tailwind CSS 4, Rust) for editing `~/.ssh/config` and `Include`d files without altering unedited lines.

## Non-negotiable invariants

1. **Lossless edits.** Never modify lines the user did not edit. Comments, order, spacing, unknown options, and line endings must round-trip identically.
2. **Pure config core.** `src/core/config/` must remain pure TypeScript with no Tauri, DOM, or Node-only runtime imports.
3. **Strict IPC boundary.** `src/lib/tauri.ts` is the only frontend file allowed to import `@tauri-apps/api`. Backend commands must never accept arbitrary file paths from the frontend; use opaque `fileId`s from `open_config` or resolve `~/.ssh` in Rust.
4. **Data safety.** Never read private keys. Never write `~/.ssh/config` without conflict checking, backup creation, and atomic replacement.
5. **Safe tests.** Tests must never read or write the real `~/.ssh` directory and must never launch GUI programs.

## Repository map

- `src/core/config/` — lossless parser, document model, edit operations, order warnings, validation
- `src/editor/store.ts` — Zustand store, shared undo/redo history, disk polling, `describeError`
- `src/lib/tauri.ts` — typed wrapper around all Tauri commands and `FileError` union
- `src/components/` — shared `Button`, `Dialog`, `Notice` primitives
- `src/features/` — `hosts/`, `raw/` (CodeMirror 6), `check/` (`ssh -G`), `save/` (diff/conflicts), `backups/`
- `src-tauri/src/` — `lib.rs`, `commands.rs`, `store/`, `includes.rs`, `check.rs`, `key_files.rs`
- `tests/` — `fixtures/` (protected by `.gitattributes`), `core/` round-trip and OpenSSH cross-checks
- `scripts/notices.mjs` — regenerates `THIRD-PARTY-NOTICES.txt`
- `docs/` — [architecture.md](docs/architecture.md), [development.md](docs/development.md), [releasing.md](docs/releasing.md), [archive/PLAN.md](docs/archive/PLAN.md)

## Commands

- `pnpm check` — run before finishing any change (`format:check`, `lint`, `typecheck`, `test`, `check:rust`)
- `pnpm format` — format JS/TS/CSS/JSON/Markdown with `oxfmt`
- `pnpm lint` — `oxlint --deny-warnings`
- `pnpm typecheck` — `tsc --noEmit` on both tsconfigs
- `pnpm test` — `vitest run`
- `pnpm check:rust` — `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings`, `cargo test --locked`
- `pnpm tauri dev` — run the desktop app (set `SSH_CONFIG_EDITOR_PATH` to use a sample config)
- `pnpm tauri build --no-bundle` — build the release binary without installers
- `pnpm notices` — refresh `THIRD-PARTY-NOTICES.txt` after dependency changes

## Conventions and gotchas

- **Adding a Tauri command:** update `src-tauri/src/commands.rs`, register it in `src-tauri/src/lib.rs`, and expose it in `src/lib/tauri.ts`. If adding an error variant, also update `src-tauri/src/store/error.rs`, `FileError` in `src/lib/tauri.ts`, and `describeError` in `src/editor/store.ts`.
- **Cross-platform Rust:** code must build and pass `clippy -D warnings` on Windows, macOS, and Linux. On Windows, do not pass `\\?\` canonicalized paths to `explorer.exe`, and preserve `ReplaceFileW` ACL handling in `src-tauri/src/store/replace.rs`.
- **UI style:** plain-text buttons (no icon library), existing `Button`/`Dialog`/`Notice` components, Tailwind CSS 4 with light and dark mode support, keyboard accessible.
- **Pinned tooling:** keep `oxfmt` (`0.84.0`) and `rust-toolchain.toml` (`1.101.0`) pinned. Do not normalize line endings in `tests/fixtures/**`.
- **Dependencies:** whenever npm or Cargo dependencies change, update lockfiles and run `pnpm notices`.
- **Releases:** the single version number lives in `src-tauri/Cargo.toml` (sync `Cargo.lock` via `cargo check`), and release notes go in `CHANGELOG.md` under `## <version> (<date>)`. See [docs/releasing.md](docs/releasing.md).

## Further reading

- [docs/architecture.md](docs/architecture.md) — system design, IPC commands, save sequence
- [docs/development.md](docs/development.md) — setup, scripts, testing workflow
- [docs/releasing.md](docs/releasing.md) — CI workflow and release checklist
- [docs/archive/PLAN.md](docs/archive/PLAN.md) — archived initial implementation plan (M0–M6)
