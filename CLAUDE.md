# Claude Code Instructions

Read and follow [AGENTS.md](AGENTS.md) for architecture, conventions, commands, and safety rules.

@AGENTS.md

## Quick reminders

- Run `pnpm check` before finishing any change (`format:check`, `lint`, `typecheck`, `test`, `check:rust`).
- Never read or write the real `~/.ssh` folder in tests or manual dev runs; set `SSH_CONFIG_EDITOR_PATH` when running `pnpm tauri dev`.
- If dependencies change, update lockfiles and run `pnpm notices` to refresh `THIRD-PARTY-NOTICES.txt`.
