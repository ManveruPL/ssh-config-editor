use std::fs;
use std::path::PathBuf;

use tempfile::TempDir;

use super::{Error, ReadOnlyReason, Store};

struct Setup {
    root: TempDir,
    store: Store,
}

impl Setup {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join(".ssh")).unwrap();
        let store = Store::new(root.path().join("backups"));
        Self { root, store }
    }

    fn with_config(content: impl AsRef<[u8]>) -> Self {
        let setup = Self::new();
        fs::write(setup.config(), content).unwrap();
        setup
    }

    fn config(&self) -> PathBuf {
        self.root.path().join(".ssh").join("config")
    }

    fn text(&self) -> String {
        fs::read_to_string(self.config()).unwrap()
    }

    /// Opens and saves, as the app does for each edit.
    fn edit(&mut self, text: &str) {
        let opened = self.store.open(&self.config()).unwrap();
        self.store.save(&opened.file_id, text, opened.hash.as_deref()).unwrap();
        assert_eq!(self.text(), text);
    }

    fn assert_no_leftovers(&self) {
        let names: Vec<_> = fs::read_dir(self.root.path().join(".ssh"))
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(names, ["config"]);
    }
}

#[test]
fn saves_exact_bytes_and_returns_the_next_hash() {
    let mut setup = Setup::with_config("Host a\r\n  User u");
    let opened = setup.store.open(&setup.config()).unwrap();
    assert_eq!(opened.text, "Host a\r\n  User u");
    assert_eq!(opened.read_only, None);

    let text = "\u{feff}Host ż\r\n  User u\n";
    let hash = setup.store.save(&opened.file_id, text, opened.hash.as_deref()).unwrap();
    assert_eq!(fs::read(setup.config()).unwrap(), text.as_bytes());
    setup.store.save(&opened.file_id, "Host b\n", Some(&hash)).unwrap();
    assert_eq!(setup.text(), "Host b\n");
    setup.assert_no_leftovers();
}

#[test]
fn creates_a_missing_file_and_folder() {
    let mut setup = Setup::new();
    fs::remove_dir(setup.root.path().join(".ssh")).unwrap();
    let opened = setup.store.open(&setup.config()).unwrap();
    assert_eq!((opened.text.as_str(), opened.hash.as_deref()), ("", None));
    assert!(!setup.root.path().join(".ssh").exists(), "opening must not create anything");

    setup.store.save(&opened.file_id, "Host a\n", None).unwrap();
    assert_eq!(setup.text(), "Host a\n");
    setup.assert_no_leftovers();
    assert_eq!(setup.store.list_backups(&opened.file_id).unwrap(), []);
}

#[test]
fn refuses_to_overwrite_an_outside_change() {
    let mut setup = Setup::with_config("Host a\n");
    let opened = setup.store.open(&setup.config()).unwrap();
    let save = |setup: &Setup| setup.store.save(&opened.file_id, "mine", opened.hash.as_deref());

    fs::write(setup.config(), "Host other\n").unwrap();
    assert_eq!(save(&setup), Err(Error::Conflict));
    assert_eq!(setup.text(), "Host other\n");

    fs::remove_file(setup.config()).unwrap();
    assert_eq!(save(&setup), Err(Error::Conflict));
    assert!(!setup.config().exists());
}

#[test]
fn reports_the_hash_on_disk() {
    let mut setup = Setup::with_config("Host a\n");
    let opened = setup.store.open(&setup.config()).unwrap();
    assert_eq!(setup.store.current_hash(&opened.file_id).unwrap(), opened.hash);
    fs::write(setup.config(), "Host b\n").unwrap();
    assert_ne!(setup.store.current_hash(&opened.file_id).unwrap(), opened.hash);
    fs::remove_file(setup.config()).unwrap();
    assert_eq!(setup.store.current_hash(&opened.file_id).unwrap(), None);
}

#[test]
fn refuses_to_overwrite_a_file_that_appeared() {
    let mut setup = Setup::new();
    let opened = setup.store.open(&setup.config()).unwrap();
    fs::write(setup.config(), "Host other\n").unwrap();
    assert_eq!(setup.store.save(&opened.file_id, "mine", None), Err(Error::Conflict));
    assert_eq!(setup.text(), "Host other\n");
}

#[test]
fn notices_a_change_during_the_save() {
    let setup = Setup::with_config("Host other\n");
    let result = super::replace::replace(&setup.config(), b"mine", b"Host a\n");
    assert_eq!(result, Err(Error::Conflict));
    let result = super::replace::create(&setup.config(), b"mine");
    assert_eq!(result, Err(Error::Conflict));
    assert_eq!(setup.text(), "Host other\n");
    setup.assert_no_leftovers();
}

#[test]
fn leaves_a_read_only_file_alone() {
    let mut setup = Setup::with_config("Host a\n");
    let writable = fs::metadata(setup.config()).unwrap().permissions();
    let mut read_only = writable.clone();
    read_only.set_readonly(true);
    fs::set_permissions(setup.config(), read_only).unwrap();

    let opened = setup.store.open(&setup.config()).unwrap();
    let result = setup.store.save(&opened.file_id, "mine", opened.hash.as_deref());
    fs::set_permissions(setup.config(), writable).unwrap(); // lets Windows delete the folder
    assert_eq!(opened.read_only, Some(ReadOnlyReason::Permissions));
    assert_eq!(result, Err(Error::ReadOnly));
    assert_eq!(setup.text(), "Host a\n");
}

#[test]
fn shows_but_never_saves_a_file_that_is_not_utf8() {
    let bytes = b"# caf\xe9\nHost a\n";
    let mut setup = Setup::with_config(bytes);
    let opened = setup.store.open(&setup.config()).unwrap();
    assert_eq!(opened.read_only, Some(ReadOnlyReason::NotUtf8));
    assert_eq!(opened.text, "# caf\u{fffd}\nHost a\n");
    let result = setup.store.save(&opened.file_id, &opened.text, opened.hash.as_deref());
    assert_eq!(result, Err(Error::NotUtf8));
    assert_eq!(fs::read(setup.config()).unwrap(), bytes);
}

#[test]
fn refuses_a_folder_in_place_of_the_file() {
    let mut setup = Setup::new();
    fs::create_dir(setup.config()).unwrap();
    assert_eq!(setup.store.open(&setup.config()).unwrap_err(), Error::NotAFile);
}

#[test]
fn does_not_save_without_a_backup() {
    let mut setup = Setup::with_config("Host a\n");
    fs::write(setup.root.path().join("backups"), "in the way").unwrap();
    let opened = setup.store.open(&setup.config()).unwrap();
    let result = setup.store.save(&opened.file_id, "mine", opened.hash.as_deref());
    assert!(matches!(result, Err(Error::Io { .. })), "{result:?}");
    assert_eq!(setup.text(), "Host a\n");
    setup.assert_no_leftovers();
}

#[test]
fn only_accepts_ids_it_handed_out() {
    let mut setup = Setup::with_config("Host a\n");
    assert_eq!(setup.store.save("nope", "mine", None), Err(Error::UnknownFile));
    assert_eq!(setup.store.list_backups("nope"), Err(Error::UnknownFile));

    setup.edit("Host b\n");
    let id = setup.store.open(&setup.config()).unwrap().file_id;
    for backup in ["", "../../.ssh/config", "000000000000001.backup"] {
        assert_eq!(setup.store.read_backup(&id, backup), Err(Error::UnknownBackup));
    }
}

#[test]
fn restores_a_backup_through_a_normal_save() {
    let mut setup = Setup::with_config("one");
    setup.edit("two");
    setup.edit("three");
    let id = setup.store.open(&setup.config()).unwrap().file_id;
    let texts = |setup: &Setup| -> Vec<String> {
        let backups = setup.store.list_backups(&id).unwrap();
        backups.iter().map(|backup| setup.store.read_backup(&id, &backup.id).unwrap()).collect()
    };
    assert_eq!(texts(&setup), ["two", "one"]);

    setup.edit("one");
    assert_eq!(texts(&setup), ["three", "two", "one"], "restoring can itself be undone");
}

#[test]
fn keeps_the_original_and_the_latest_twenty() {
    let mut setup = Setup::with_config("0");
    for version in 1..=30 {
        setup.edit(&version.to_string());
    }
    let id = setup.store.open(&setup.config()).unwrap().file_id;
    let backups = setup.store.list_backups(&id).unwrap();
    let texts: Vec<_> =
        backups.iter().map(|backup| setup.store.read_backup(&id, &backup.id).unwrap()).collect();
    let expected: Vec<_> = (10..=29).rev().chain([0]).map(|n| n.to_string()).collect();
    assert_eq!(texts, expected);
    let originals: Vec<_> = backups.iter().map(|backup| backup.is_original).collect();
    assert_eq!(originals.iter().filter(|original| **original).count(), 1);
    assert_eq!(originals.last(), Some(&true));
}

#[test]
fn saving_the_same_text_changes_nothing() {
    let mut setup = Setup::with_config("Host a\n");
    let before = fs::metadata(setup.config()).unwrap().modified().unwrap();
    setup.edit("Host a\n");
    assert_eq!(fs::metadata(setup.config()).unwrap().modified().unwrap(), before);
    assert!(!setup.root.path().join("backups").exists());
}

#[cfg(unix)]
mod unix {
    use std::os::unix::fs::{PermissionsExt, symlink};

    use super::*;

    fn mode(path: impl AsRef<std::path::Path>) -> u32 {
        fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn keeps_the_file_mode() {
        for wanted in [0o600, 0o644, 0o640] {
            let mut setup = Setup::with_config("Host a\n");
            fs::set_permissions(setup.config(), fs::Permissions::from_mode(wanted)).unwrap();
            setup.edit("Host b\n");
            assert_eq!(mode(setup.config()), wanted);
        }
    }

    #[test]
    fn new_files_and_backups_are_private() {
        let mut setup = Setup::new();
        fs::remove_dir(setup.root.path().join(".ssh")).unwrap();
        setup.edit("Host a\n");
        assert_eq!(mode(setup.root.path().join(".ssh")), 0o700);
        assert_eq!(mode(setup.config()), 0o600);

        setup.edit("Host b\n");
        let folder = fs::read_dir(setup.root.path().join("backups")).unwrap().next().unwrap();
        let folder = folder.unwrap().path();
        assert_eq!(mode(&folder), 0o700);
        for backup in fs::read_dir(folder).unwrap() {
            assert_eq!(mode(backup.unwrap().path()), 0o600);
        }
    }

    #[test]
    fn edits_the_file_behind_a_link() {
        let mut setup = Setup::new();
        let dotfile = setup.root.path().join("dotfile");
        fs::write(&dotfile, "Host a\n").unwrap();
        symlink("../dotfile", setup.config()).unwrap();
        setup.edit("Host b\n");
        assert_eq!(fs::read_to_string(&dotfile).unwrap(), "Host b\n");
        assert_eq!(fs::read_link(setup.config()).unwrap(), PathBuf::from("../dotfile"));

        fs::remove_file(&dotfile).unwrap();
        assert_eq!(setup.store.open(&setup.config()).unwrap_err(), Error::BrokenLink);
    }

    #[test]
    fn a_failed_write_leaves_the_file_alone() {
        let mut setup = Setup::with_config("Host a\n");
        let folder = setup.root.path().join(".ssh");
        let opened = setup.store.open(&setup.config()).unwrap();
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o500)).unwrap();
        if fs::write(folder.join("probe"), "").is_ok() {
            return; // root ignores folder permissions
        }
        let result = setup.store.save(&opened.file_id, "mine", opened.hash.as_deref());
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(matches!(result, Err(Error::Io { .. })), "{result:?}");
        assert_eq!(setup.text(), "Host a\n");
        setup.assert_no_leftovers();
    }
}

#[cfg(windows)]
mod windows {
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use std::path::Path;
    use std::process::Command;
    use std::{thread, time::Duration};

    use super::*;

    fn run(program: &str, args: &[&str]) -> String {
        let output = Command::new(program).args(args).output().unwrap();
        let text = String::from_utf8_lossy(&output.stdout).into_owned();
        assert!(output.status.success(), "{program} {args:?}: {text}");
        text
    }

    fn access_list(path: &Path) -> String {
        run("icacls", &[path.to_str().unwrap()])
    }

    /// Blocks other programs from replacing the file, as some editors do.
    fn hold_open(path: &Path) -> fs::File {
        const FILE_SHARE_READ: u32 = 1;
        fs::OpenOptions::new().read(true).share_mode(FILE_SHARE_READ).open(path).unwrap()
    }

    #[test]
    fn keeps_the_access_list_and_attributes() {
        const FILE_ATTRIBUTE_HIDDEN: u32 = 2;
        let mut setup = Setup::with_config("Host a\n");
        let config = setup.config();
        let path = config.to_str().unwrap();
        let inherited = access_list(&config);
        // Only the current user, plus read access for Guests to make the list distinctive.
        let user = run("whoami", &[]).trim().to_owned();
        run("icacls", &[path, "/inheritance:r", "/grant:r", &format!("{user}:F")]);
        run("icacls", &[path, "/grant", "*S-1-5-32-546:R"]);
        run("attrib", &["+h", path]);
        let before = access_list(&config);
        assert_ne!(before, inherited);

        setup.edit("Host b\n");
        assert_eq!(access_list(&config), before);
        let attributes = fs::metadata(&config).unwrap().file_attributes();
        assert_ne!(attributes & FILE_ATTRIBUTE_HIDDEN, 0);
        setup.assert_no_leftovers();
    }

    #[test]
    fn a_failed_write_leaves_the_file_alone() {
        let mut setup = Setup::with_config("Host a\n");
        let opened = setup.store.open(&setup.config()).unwrap();
        let handle = hold_open(&setup.config());
        for _ in 0..2 {
            let result = setup.store.save(&opened.file_id, "mine", opened.hash.as_deref());
            assert!(matches!(result, Err(Error::Io { .. })), "{result:?}");
        }
        assert_eq!(setup.text(), "Host a\n");
        setup.assert_no_leftovers();
        assert_eq!(setup.store.list_backups(&opened.file_id).unwrap().len(), 1);

        drop(handle);
        setup.edit("mine");
    }

    #[test]
    fn waits_for_a_program_that_holds_the_file_briefly() {
        let mut setup = Setup::with_config("Host a\n");
        let handle = hold_open(&setup.config());
        let release = thread::spawn(move || {
            thread::sleep(Duration::from_millis(120));
            drop(handle);
        });
        setup.edit("Host b\n");
        release.join().unwrap();
        setup.assert_no_leftovers();
    }

    /// File links need extra rights on Windows, but anyone can link a folder.
    #[test]
    fn edits_through_a_linked_folder() {
        let mut setup = Setup::new();
        let link = setup.root.path().join(".ssh");
        let real = setup.root.path().join("dotfiles");
        fs::rename(&link, &real).unwrap();
        fs::write(real.join("config"), "Host a\n").unwrap();
        run("cmd", &["/C", "mklink", "/J", link.to_str().unwrap(), real.to_str().unwrap()]);
        setup.edit("Host b\n");
        assert_eq!(fs::read_to_string(real.join("config")).unwrap(), "Host b\n");
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        setup.assert_no_leftovers();
    }
}
