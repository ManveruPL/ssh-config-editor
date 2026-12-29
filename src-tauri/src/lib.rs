mod check;
mod commands;
mod includes;
mod key_files;
mod store;

use std::sync::Mutex;

use tauri::Manager;

use commands::AppStore;
use store::Store;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let backups = app.path().app_data_dir()?.join("backups");
            app.manage(AppStore(Mutex::new(Store::new(backups))));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::open_config,
            commands::open_file,
            commands::save_config,
            commands::list_backups,
            commands::read_backup,
            commands::current_hash,
            commands::check_host,
            commands::pick_key_file,
            commands::missing_key_files,
            commands::open_ssh_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
