//! Opens and saves config files without ever leaving one half-written.

mod backups;
mod error;
mod replace;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;
use sha2::{Digest, Sha256};

pub use backups::Backup;
pub use error::{Error, Result};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedFile {
    /// The interface uses this instead of a path, so it cannot ask for arbitrary files.
    pub file_id: String,
    /// For display only.
    pub path: String,
    pub text: String,
    /// `None` when the file does not exist yet. Pass it back when saving.
    pub hash: Option<String>,
    /// Why the file can be viewed but not saved.
    pub read_only: Option<ReadOnlyReason>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ReadOnlyReason {
    Permissions,
    /// The text contains replacement characters, so saving it would lose data.
    NotUtf8,
}

pub struct Store {
    backups_dir: PathBuf,
    files: HashMap<String, PathBuf>,
}

impl Store {
    pub fn new(backups_dir: PathBuf) -> Self {
        Self { backups_dir, files: HashMap::new() }
    }

    pub fn open(&mut self, path: &Path) -> Result<OpenedFile> {
        let content = read_target(&resolve(path)?)?;
        let file_id = hash(path.as_os_str().as_encoded_bytes())[..16].to_owned();
        self.files.insert(file_id.clone(), path.to_owned());

        let (text, read_only) = match &content {
            None => (String::new(), None),
            Some(content) => match str::from_utf8(&content.bytes) {
                Ok(text) => {
                    (text.to_owned(), content.read_only.then_some(ReadOnlyReason::Permissions))
                }
                Err(_) => (
                    String::from_utf8_lossy(&content.bytes).into_owned(),
                    Some(ReadOnlyReason::NotUtf8),
                ),
            },
        };
        Ok(OpenedFile {
            file_id,
            path: path.display().to_string(),
            text,
            hash: content.map(|content| hash(&content.bytes)),
            read_only,
        })
    }

    pub fn reopen(&mut self, file_id: &str) -> Result<OpenedFile> {
        let path = self.path(file_id)?.to_owned();
        self.open(&path)
    }

    /// Saves only if the file still has the content that was opened, and returns the new hash.
    pub fn save(&self, file_id: &str, text: &str, opened_hash: Option<&str>) -> Result<String> {
        let target = resolve(self.path(file_id)?)?;
        let current = read_target(&target)?;
        if current.as_ref().map(|content| hash(&content.bytes)).as_deref() != opened_hash {
            return Err(Error::Conflict);
        }
        let new_hash = hash(text.as_bytes());

        let Some(current) = current else {
            replace::create(&target, text.as_bytes())?;
            return Ok(new_hash);
        };
        if current.bytes == text.as_bytes() {
            return Ok(new_hash);
        }
        if current.read_only {
            return Err(Error::ReadOnly);
        }
        if str::from_utf8(&current.bytes).is_err() {
            return Err(Error::NotUtf8);
        }
        backups::add(&self.backups_of(file_id), &current.bytes)?;
        replace::replace(&target, text.as_bytes(), &current.bytes)?;
        Ok(new_hash)
    }

    /// The hash of what is on disk now, to notice changes by other programs.
    pub fn current_hash(&self, file_id: &str) -> Result<Option<String>> {
        let content = read_target(&resolve(self.path(file_id)?)?)?;
        Ok(content.map(|content| hash(&content.bytes)))
    }

    /// Newest first.
    pub fn list_backups(&self, file_id: &str) -> Result<Vec<Backup>> {
        self.path(file_id)?;
        backups::list(&self.backups_of(file_id))
    }

    /// Returns the text of a backup. Restoring it is an ordinary save, with its diff and checks.
    pub fn read_backup(&self, file_id: &str, backup_id: &str) -> Result<String> {
        self.path(file_id)?;
        backups::read(&self.backups_of(file_id), backup_id)
    }

    fn path(&self, file_id: &str) -> Result<&Path> {
        self.files.get(file_id).map(PathBuf::as_path).ok_or(Error::UnknownFile)
    }

    fn backups_of(&self, file_id: &str) -> PathBuf {
        self.backups_dir.join(file_id)
    }
}

struct Content {
    bytes: Vec<u8>,
    read_only: bool,
}

/// Follows links, so that a config kept in a dotfiles folder is edited there and stays linked.
fn resolve(path: &Path) -> Result<PathBuf> {
    match fs::canonicalize(path) {
        Ok(target) => Ok(target),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            if fs::symlink_metadata(path).is_ok() {
                return Err(Error::BrokenLink);
            }
            Ok(path.to_owned())
        }
        Err(error) => Err(error.into()),
    }
}

fn read_target(target: &Path) -> Result<Option<Content>> {
    let metadata = match fs::metadata(target) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    if !metadata.is_file() {
        return Err(Error::NotAFile);
    }
    let bytes = fs::read(target)?;
    Ok(Some(Content { bytes, read_only: metadata.permissions().readonly() }))
}

fn hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
}
