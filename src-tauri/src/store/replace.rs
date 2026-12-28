//! Writes a complete temporary file next to the target, then swaps it in as one step.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::Path;

use tempfile::TempPath;

use super::{Error, Result};

/// Creates a file that must not exist yet, with its folder if needed.
pub fn create(target: &Path, bytes: &[u8]) -> Result<()> {
    let folder = parent(target)?;
    create_private_dir(folder)?;
    let (_, temporary) = write_temporary(folder, bytes)?;
    temporary.persist_noclobber(target).map_err(|error| match error.error.kind() {
        io::ErrorKind::AlreadyExists => Error::Conflict,
        _ => error.error.into(),
    })?;
    sync_folder(folder);
    Ok(())
}

/// Replaces a file and keeps its permissions. `expected` is what the file should still contain.
pub fn replace(target: &Path, bytes: &[u8], expected: &[u8]) -> Result<()> {
    let folder = parent(target)?;
    let (file, temporary) = write_temporary(folder, bytes)?;
    copy_ownership(target, &file)?;
    // Windows cannot swap in a file that is still open.
    drop(file);
    // Backing up and flushing take a moment, so look again just before the swap.
    if fs::read(target)? != expected {
        return Err(Error::Conflict);
    }
    swap(temporary, target)?;
    sync_folder(folder);
    Ok(())
}

pub fn create_private_dir(folder: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(folder)
}

fn parent(target: &Path) -> io::Result<&Path> {
    target.parent().ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))
}

/// The file is deleted again unless it is swapped into place.
fn write_temporary(folder: &Path, bytes: &[u8]) -> io::Result<(File, TempPath)> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);

    let (mut file, path) = tempfile::Builder::new()
        .prefix(".ssh-config-editor-")
        .make_in(folder, |path| options.open(path))?
        .into_parts();
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok((file, path))
}

#[cfg(unix)]
fn copy_ownership(target: &Path, file: &File) -> io::Result<()> {
    use std::os::unix::fs::{MetadataExt, fchown};

    let wanted = fs::metadata(target)?;
    let actual = file.metadata()?;
    if wanted.uid() != actual.uid() {
        fchown(file, Some(wanted.uid()), None)?;
    }
    if wanted.gid() != actual.gid() {
        fchown(file, None, Some(wanted.gid()))?;
    }
    // Changing the owner can clear mode bits, so this comes last.
    file.set_permissions(wanted.permissions())
}

#[cfg(windows)]
fn copy_ownership(_target: &Path, _file: &File) -> io::Result<()> {
    Ok(()) // `ReplaceFileW` keeps the access list of the file it replaces.
}

#[cfg(unix)]
fn swap(temporary: TempPath, target: &Path) -> io::Result<()> {
    temporary.persist(target).map_err(|error| error.error)
}

#[cfg(windows)]
fn swap(temporary: TempPath, target: &Path) -> io::Result<()> {
    use std::{thread, time::Duration};

    use windows_sys::Win32::Foundation::{
        ERROR_ACCESS_DENIED, ERROR_SHARING_VIOLATION, ERROR_UNABLE_TO_MOVE_REPLACEMENT_2,
        ERROR_UNABLE_TO_REMOVE_REPLACED,
    };

    // Without a name for the old file, a failed swap could leave no file at the target at all.
    let mut old = temporary.as_os_str().to_owned();
    old.push(".old");
    let old = Path::new(&old);

    let mut attempts = 0;
    loop {
        let Err(error) = replace_file(target, &temporary, old) else {
            let _ = fs::remove_file(old);
            return Ok(());
        };
        let code = error.raw_os_error().unwrap_or_default().cast_unsigned();
        if code == ERROR_UNABLE_TO_MOVE_REPLACEMENT_2 {
            // The target was already renamed: put it back.
            fs::rename(old, target)?;
        }
        // Virus scanners and indexers often hold a new file open for a moment.
        let busy = [ERROR_ACCESS_DENIED, ERROR_SHARING_VIOLATION, ERROR_UNABLE_TO_REMOVE_REPLACED]
            .contains(&code);
        attempts += 1;
        if !busy || attempts == 10 {
            return Err(error);
        }
        thread::sleep(Duration::from_millis(50));
    }
}

#[cfg(windows)]
fn replace_file(target: &Path, replacement: &Path, old: &Path) -> io::Result<()> {
    use std::{os::windows::ffi::OsStrExt, ptr};

    use windows_sys::Win32::Storage::FileSystem::ReplaceFileW;

    let wide = |path: &Path| -> Vec<u16> { path.as_os_str().encode_wide().chain([0]).collect() };
    let (target, replacement, old) = (wide(target), wide(replacement), wide(old));
    // SAFETY: the three pointers are to null-terminated strings that outlive the call.
    let replaced = unsafe {
        ReplaceFileW(
            target.as_ptr(),
            replacement.as_ptr(),
            old.as_ptr(),
            0,
            ptr::null(),
            ptr::null(),
        )
    };
    if replaced == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
}

/// Makes the rename itself survive a power cut. The content is already safe, so errors are ignored.
#[cfg(unix)]
fn sync_folder(folder: &Path) {
    let _ = File::open(folder).and_then(|folder| folder.sync_all());
}

#[cfg(windows)]
fn sync_folder(_folder: &Path) {}
