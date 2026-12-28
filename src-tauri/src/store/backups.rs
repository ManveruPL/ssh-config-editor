//! One folder of numbered copies per config file.

use std::fs;
use std::io;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

use super::{Error, Result, replace};

/// How many recent backups to keep, besides the very first one.
const KEEP_LATEST: usize = 20;
const EXTENSION: &str = ".backup";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    pub id: String,
    /// Milliseconds since 1970.
    pub created_at: u64,
    pub size: u64,
    /// The file as it was before this app first changed it. Never deleted.
    pub is_original: bool,
}

pub fn add(folder: &Path, bytes: &[u8]) -> Result<()> {
    replace::create_private_dir(folder)?;
    let existing = list(folder)?;
    let latest = existing.first();
    if let Some(latest) = latest
        && fs::read(folder.join(&latest.id))? == bytes
    {
        // Retrying a failed save must not push out older backups.
        return Ok(());
    }
    // Stay in order even if the clock was set back.
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
    let now = u64::try_from(now).unwrap_or(u64::MAX);
    let created_at = latest.map_or(now, |latest| now.max(latest.created_at + 1));
    replace::create(&folder.join(format!("{created_at:015}{EXTENSION}")), bytes)?;

    for old in list(folder)?.iter().skip(KEEP_LATEST).filter(|backup| !backup.is_original) {
        // The new backup is safe, so a leftover old one is no reason to refuse the save.
        let _ = fs::remove_file(folder.join(&old.id));
    }
    Ok(())
}

/// Newest first.
pub fn list(folder: &Path) -> Result<Vec<Backup>> {
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };
    let mut backups = Vec::new();
    for entry in entries {
        let entry = entry?;
        let Ok(id) = entry.file_name().into_string() else { continue };
        let Some(created_at) = id.strip_suffix(EXTENSION).and_then(|name| name.parse().ok()) else {
            continue;
        };
        backups.push(Backup { id, created_at, size: entry.metadata()?.len(), is_original: false });
    }
    backups.sort_by_key(|backup| std::cmp::Reverse(backup.created_at));
    if let Some(oldest) = backups.last_mut() {
        oldest.is_original = true;
    }
    Ok(backups)
}

pub fn read(folder: &Path, id: &str) -> Result<String> {
    // Only names from the list are accepted, so an id cannot point outside the folder.
    if !list(folder)?.iter().any(|backup| backup.id == id) {
        return Err(Error::UnknownBackup);
    }
    String::from_utf8(fs::read(folder.join(id))?).map_err(|_| Error::NotUtf8)
}
