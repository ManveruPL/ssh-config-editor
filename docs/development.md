# Development

Local setup, scripts, testing and coding conventions. For design details, see [architecture.md](architecture.md). For build machines and releases, see [releasing.md](releasing.md).

## Prerequisites

- **Node.js 26** and **pnpm 12** (the `packageManager` field pins `pnpm@12.11.2`).
- **Rust 1.101.0** (pinned in `rust-toolchain.toml` with `clippy` and `rustfmt`).
- **Tauri v2 system prerequisites**: <https://v2.tauri.app/start/prerequisites/>.

Recommended VS Code extensions are listed in `.vscode/extensions.json`: `tauri-apps.tauri-vscode`, `rust-lang.rust-analyzer` and `oxc.oxc-vscode`.

## Running locally

```sh
pnpm install
pnpm tauri dev
```

The Vite dev server runs strictly on port `1420` to match `build.devUrl` in `src-tauri/tauri.conf.json`.

To avoid editing your real `~/.ssh/config` during development, set `SSH_CONFIG_EDITOR_PATH` to a sample file. Release builds ignore this variable.

```sh
# PowerShell
$env:SSH_CONFIG_EDITOR_PATH = "$PWD\tests\fixtures\realistic.conf"
pnpm tauri dev
```

```sh
# bash / zsh
SSH_CONFIG_EDITOR_PATH="$PWD/tests/fixtures/realistic.conf" pnpm tauri dev
```

## Scripts

| Command                        | What it does                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                     | Run the Vite frontend dev server on port `1420`                                                         |
| `pnpm build`                   | Type-check and build the frontend into `dist/`                                                          |
| `pnpm tauri dev`               | Start the Tauri desktop app in development mode                                                         |
| `pnpm tauri build --no-bundle` | Build a fast local release binary without creating installers                                           |
| `pnpm tauri build`             | Build the release binary and OS installers                                                              |
| `pnpm format`                  | Format JS, TS, CSS, JSON and Markdown with `oxfmt`                                                      |
| `pnpm format:check`            | Verify formatting with `oxfmt --check`                                                                  |
| `pnpm lint`                    | Lint with `oxlint --deny-warnings`                                                                      |
| `pnpm typecheck`               | Run `tsc --noEmit` on both `tsconfig.json` and `tsconfig.node.json`                                     |
| `pnpm test`                    | Run all Vitest suites once                                                                              |
| `pnpm check:rust`              | Run `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D warnings` and `cargo test --locked` |
| `pnpm check`                   | Run `format:check`, `lint`, `typecheck`, `test` and `check:rust`                                        |
| `pnpm notices`                 | Regenerate `THIRD-PARTY-NOTICES.txt` from npm and Cargo dependency metadata                             |

## Testing

All tests use temporary folders or mocks and never read or write the real `~/.ssh`.

- **Config engine and fixtures** (`src/core/config/*.test.ts`, `tests/core/*.test.ts`):
  - Round-trip tests against sample files in `tests/fixtures/` (line endings are protected by `tests/fixtures/** -text` in `.gitattributes`).
  - Property-based tests using `fast-check`.
  - Cross-checks against the `ssh-config` dev dependency and the installed `ssh -G` binary.
- **UI integration tests** (`src/App.test.tsx`):
  - Run in `jsdom` (via the `// @vitest-environment jsdom` directive) with `src/lib/tauri.ts` mocked.
- **Rust unit tests** (`cargo test --locked` in `src-tauri/`):
  - Cover safe saving, conflict detection, backups, symlinks, Windows ACL preservation, `Include` traversal, `ssh -G` execution/timeouts, key-file checks and directory validation for `open_ssh_dir`.
  - Unit tests must never launch GUI programs such as File Explorer.

## Formatting, linting and dependencies

- **oxfmt** is pinned to exact version `0.84.0` (`.oxfmtrc.json`: `printWidth: 100`, `sortImports: true`, `sortTailwindcss`).
- **oxlint** runs with `--deny-warnings` (`.oxlintrc.json`).
- **rustfmt** uses `use_small_heuristics = "Max"` (`src-tauri/rustfmt.toml`).
- **clippy** runs with `--all-targets --locked -- -D warnings`.

When adding or updating dependencies:

1. Update the lockfiles (`pnpm-lock.yaml`, `src-tauri/Cargo.lock`).
2. Run `pnpm notices` (`scripts/notices.mjs`) to refresh `THIRD-PARTY-NOTICES.txt`.
3. Run `pnpm check`.
