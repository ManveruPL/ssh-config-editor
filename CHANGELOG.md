# Changelog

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
