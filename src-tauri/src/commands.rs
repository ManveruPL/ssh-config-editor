//! The only functions the interface can call.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, MutexGuard, PoisonError};

use tauri::{AppHandle, Manager, State, Window};
use tauri_plugin_dialog::DialogExt;

use crate::check::{self, Check};
use crate::includes::{self, Config};
use crate::key_files;
use crate::store::{Backup, Error, OpenedFile, Result, Store};

/// The lock also keeps two saves from overlapping.
pub struct AppStore(pub Mutex<Store>);

impl AppStore {
    fn lock(&self) -> MutexGuard<'_, Store> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

// `async` runs these off the main thread, so a slow disk cannot freeze the window.

#[tauri::command(async)]
pub fn open_config(app: AppHandle, store: State<'_, AppStore>) -> Result<Config> {
    includes::open(&mut store.lock(), &config_path(&app)?, &home(&app)?)
}

/// Reads one of the files from `open_config` again.
#[tauri::command(async)]
pub fn open_file(store: State<'_, AppStore>, file_id: String) -> Result<OpenedFile> {
    store.lock().reopen(&file_id)
}

#[tauri::command(async)]
pub fn save_config(
    store: State<'_, AppStore>,
    file_id: String,
    text: String,
    opened_hash: Option<String>,
) -> Result<String> {
    store.lock().save(&file_id, &text, opened_hash.as_deref())
}

#[tauri::command(async)]
pub fn list_backups(store: State<'_, AppStore>, file_id: String) -> Result<Vec<Backup>> {
    store.lock().list_backups(&file_id)
}

#[tauri::command(async)]
pub fn read_backup(
    store: State<'_, AppStore>,
    file_id: String,
    backup_id: String,
) -> Result<String> {
    store.lock().read_backup(&file_id, &backup_id)
}

#[tauri::command(async)]
pub fn current_hash(store: State<'_, AppStore>, file_id: String) -> Result<Option<String>> {
    store.lock().current_hash(&file_id)
}

/// Checks unsaved text. Nothing is written to the config.
#[tauri::command(async)]
pub fn check_host(
    app: AppHandle,
    text: String,
    host: String,
    allow_commands: bool,
) -> Result<Check> {
    check::check(&text, &host, allow_commands, &home(&app)?)
}

/// Returns the chosen path in the form `IdentityFile` expects, or `None` if cancelled.
#[tauri::command(async)]
pub fn pick_key_file(app: AppHandle, window: Window) -> Result<Option<String>> {
    let home = home(&app)?;
    let picked = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Choose a key file")
        .set_directory(home.join(".ssh"))
        .blocking_pick_file();
    let path = picked.and_then(|file| file.into_path().ok());
    Ok(path.and_then(|path| key_files::to_option(&path, &home)))
}

/// Tells which key files do not exist. Their content is never read.
#[tauri::command(async)]
pub fn missing_key_files(app: AppHandle, paths: Vec<String>) -> Result<Vec<String>> {
    Ok(key_files::missing(paths, &home(&app)?))
}

/// Opens `~/.ssh` in the system file manager.
#[tauri::command(async)]
pub fn open_ssh_dir(app: AppHandle) -> Result<()> {
    open_directory(&home(&app)?.join(".ssh"))
}

fn open_directory(dir: &Path) -> Result<()> {
    validate_directory(dir)?;
    launch_file_manager(dir)
}

fn validate_directory(dir: &Path) -> Result<()> {
    match fs::metadata(dir) {
        Ok(metadata) if metadata.is_dir() => Ok(()),
        Ok(_) => Err(Error::Io { message: format!("{} is not a folder.", dir.display()) }),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Err(Error::SshDirMissing),
        Err(error) => Err(error.into()),
    }
}

#[cfg(windows)]
fn launch_file_manager(dir: &Path) -> Result<()> {
    let explorer = std::env::var_os("SystemRoot")
        .map(|root| PathBuf::from(root).join("explorer.exe"))
        .filter(|path| path.is_file())
        .unwrap_or_else(|| PathBuf::from("explorer.exe"));
    Command::new(explorer)
        .arg(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn launch_file_manager(dir: &Path) -> Result<()> {
    let status = Command::new("/usr/bin/open")
        .arg(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()?;
    if status.success() {
        Ok(())
    } else {
        Err(Error::Io { message: format!("Could not open {}.", dir.display()) })
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn launch_file_manager(dir: &Path) -> Result<()> {
    let mut child = Command::new("xdg-open")
        .arg(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

fn config_path(app: &AppHandle) -> Result<PathBuf> {
    // Lets development builds work on a sample instead of the real config.
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("SSH_CONFIG_EDITOR_PATH") {
        return Ok(path.into());
    }
    Ok(home(app)?.join(".ssh").join("config"))
}

fn home(app: &AppHandle) -> Result<PathBuf> {
    app.path().home_dir().map_err(|error| Error::Io { message: error.to_string() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_missing_ssh_directory() {
        let temp = tempfile::tempdir().unwrap();
        let missing = temp.path().join(".ssh");
        assert_eq!(open_directory(&missing), Err(Error::SshDirMissing));
    }

    #[test]
    fn rejects_regular_file_as_directory() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join(".ssh");
        fs::write(&file, "").unwrap();
        assert!(matches!(validate_directory(&file), Err(Error::Io { .. })));
    }

    #[test]
    fn accepts_existing_directory() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join(".ssh");
        fs::create_dir(&dir).unwrap();
        assert_eq!(validate_directory(&dir), Ok(()));
    }
}
