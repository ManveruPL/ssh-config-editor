# SSH Config Editor

A small desktop app for Windows, macOS and Linux that edits `~/.ssh/config` through forms. It only changes the lines you edit, shows every change before saving, and keeps backups. It works offline and never reads your private keys.

![The app with a sample config](docs/screenshot.png)

## Install

The installers are not signed, so Windows and macOS warn about them.

| System                     | File               | First start                                                                           |
| -------------------------- | ------------------ | ------------------------------------------------------------------------------------- |
| Windows 10 and 11          | `…_x64-setup.exe`  | If SmartScreen appears, choose **More info**, then **Run anyway**                     |
| macOS 13.3 or later        | `…_universal.dmg`  | Open it once, then choose **Open Anyway** in **System Settings > Privacy & Security** |
| Debian, Ubuntu and similar | `…_amd64.deb`      | Install it with `sudo apt install ./<file>`                                           |
| Other Linux                | `…_amd64.AppImage` | Make it executable with `chmod +x <file>`, then run it                                |

## Good to know

- **Backups** are in the app's data folder and open from the **Backups** button. The first version of each file is kept for good, plus the latest 20.
- **Open .ssh** opens `~/.ssh` in your system file manager so you can quickly copy public keys or inspect files.
- **`Match exec`** makes `ssh` run a command. The app asks before a check would do that.
- **Windows can have two `ssh` programs.** The one from Git does not follow `Include C:\…`, and the one from Windows does not follow `Include /c/…`. Paths such as `~/.ssh/conf.d/*` work with both.

## Develop

You need Node 26, pnpm, [Rust](https://rustup.rs) and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```sh
pnpm install
pnpm tauri dev    # start the app
pnpm check        # format, lint, types and all tests
pnpm tauri build  # make the installer
```

`pnpm tauri dev` opens your real config. To use a sample instead, set `SSH_CONFIG_EDITOR_PATH` to its path. Release builds ignore this setting.

Documentation:

- [docs/architecture.md](docs/architecture.md) — architecture, config model and backend design
- [docs/development.md](docs/development.md) — local setup, commands and tests
- [docs/releasing.md](docs/releasing.md) — build machine and releases
- [docs/archive/PLAN.md](docs/archive/PLAN.md) — original implementation plan (archived)

## Licence

Copyright © 2026 ManveruPL. This program is free software under the [GNU General Public License, version 3](LICENSE). It comes without any warranty.

The packages it contains have their own licences, listed in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
