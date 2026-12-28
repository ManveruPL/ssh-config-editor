mod commands;
mod store;

use std::sync::Mutex;

use tauri::Manager;

use commands::AppStore;
use store::Store;

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let backups = app.path().app_data_dir()?.join("backups");
            app.manage(AppStore(Mutex::new(Store::new(backups))));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::open_config,
            commands::save_config,
            commands::list_backups,
            commands::read_backup,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
