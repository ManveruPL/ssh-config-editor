# Changelog

## 0.1.4 (2026-12-29)

- Repository cleanup and documentation: archived the initial plan to `docs/archive/PLAN.md`, added `docs/architecture.md`, `docs/development.md`, `AGENTS.md`, and `CLAUDE.md`, and updated `README.md`.

The installers are still not signed, so Windows and macOS show a warning.

## 0.1.3 (2026-12-29)

- Open the `.ssh` folder directly from the header to quickly access keys such as public keys.

The installers are still not signed, so Windows and macOS show a warning.

## 0.1.2 (2026-12-28)

- The app is now under the GPL-3.0 licence. The installers contain it, together with the licences of the packages used.

The installers are still not signed, so Windows and macOS show a warning.

## 0.1.1 (2026-12-28)

- Search and replace inside the text view with Ctrl+F (Cmd+F on macOS). It used to jump to the host search.
- The selected host stays selected when a reload or a restored backup changes the file in several places.

The installers are still not signed, so Windows and macOS show a warning.

## 0.1.0 (2026-12-28)

First version.

- Edit hosts, `Match` rules, key files and port forwarding through forms, or the whole file as text.
- Comments, order, spacing and line endings stay as they are.
- Every save shows the changes first and keeps a backup.
- Files reached through `Include` are shown and saved separately.
- Changes made by other programs are noticed and never overwritten without asking.
- Warnings for misspelled options, missing key files and options that have no effect.
- Check how the installed `ssh` reads a host, without connecting.

The installers are not signed, so Windows and macOS show a warning. The macOS and Linux versions have been built and tested automatically, but not tried by hand yet.
