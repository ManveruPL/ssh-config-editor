# Builds and releases

`.github/workflows/build.yml` has two modes.

|              | Fast                                      | Clean                                             |
| ------------ | ----------------------------------------- | ------------------------------------------------- |
| Runs for     | Pushes to `main`, pull requests, manually | `v*` tags, manually                               |
| Machine      | Own Windows runner                        | Own Windows runner, plus GitHub's Linux and macOS |
| Earlier work | Kept, so only changes are rebuilt         | Deleted first                                     |
| Result       | Checked and built, nothing to download    | Installers, and a draft release for tags          |

GitHub's machines use the account's free minutes for private repositories, and macOS counts for more than Linux. That is why they only run in clean mode.

## Set up the Windows runner

Until this is done, pushes are not built, and GitHub's Windows machines make the installers.

1. Create a separate Windows account that is not an administrator, for example `runner`. Builds run code from npm and crates.io packages, and this keeps them away from your SSH keys.
2. Sign in to that account and install Rust with [rustup](https://rustup.rs). Git, Node 26, pnpm, PowerShell 7 and the Visual Studio C++ Build Tools must be installed for all users.
3. On GitHub, open **Settings > Actions > Runners > New self-hosted runner**, choose Windows, and follow the commands. Use a folder the account can write to, such as `C:\actions-runner`.
4. When asked, install it as a service that runs under that account. This step needs an administrator.
5. Under **Settings > Secrets and variables > Actions > Variables**, add `WINDOWS_RUNNER` with the value `self-hosted`.
6. Run the workflow by hand in fast mode to test it.

Only use this runner while the repository is private. In a public one, a pull request from a stranger could run code on it.

## Release

1. If dependencies changed, run `pnpm notices` to update `THIRD-PARTY-NOTICES.txt`.
2. Set the version in `src-tauri/Cargo.toml`, run `cargo check` in `src-tauri` to update `Cargo.lock`, then run `pnpm check`.
3. Add a `## <version> (<date>)` section to `CHANGELOG.md`, then commit and push. It becomes the text of the release.
4. Run the workflow by hand in clean mode, and try each installer on its own system: install, open, edit, save, restore a backup, uninstall.
5. Tag and push: `git tag v0.1.0`, then `git push origin v0.1.0`.
6. Check the draft under **Releases** and publish it.
