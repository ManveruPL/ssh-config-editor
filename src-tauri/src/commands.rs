//! The only functions the interface can call.

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};

use tauri::{AppHandle, Manager, State};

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
pub fn open_config(app: AppHandle, store: State<'_, AppStore>) -> Result<OpenedFile> {
    store.lock().open(&config_path(&app)?)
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

fn config_path(app: &AppHandle) -> Result<PathBuf> {
    // Lets development builds work on a sample instead of the real config.
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("SSH_CONFIG_EDITOR_PATH") {
        return Ok(path.into());
    }
    let home = app.path().home_dir().map_err(|error| Error::Io { message: error.to_string() })?;
    Ok(home.join(".ssh").join("config"))
}
