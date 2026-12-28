//! Follows `Include` lines, so that every file `ssh` reads can be edited.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::store::{Error, OpenedFile, Result, Store};

/// The same limit as in OpenSSH.
pub const MAX_DEPTH: usize = 16;

#[derive(Debug, Serialize)]
pub struct Config {
    /// The main file first, then the others in the order `ssh` reads them. Each appears once.
    pub files: Vec<OpenedFile>,
    pub skipped: Vec<Skipped>,
}

/// An `Include` that was not followed, or only in part.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skipped {
    pub file_id: String,
    pub line: String,
    pub reason: Reason,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    /// Which files it means depends on more than the line itself.
    Unclear,
    Unreadable,
    /// The file includes itself, directly or through others.
    Loop,
    TooDeep,
}

pub fn open(store: &mut Store, main: &Path, home: &Path) -> Result<Config> {
    let file = store.open(main)?;
    let mut opening = Opening {
        store,
        home,
        seen: HashSet::new(),
        config: Config { files: Vec::new(), skipped: Vec::new() },
    };
    opening.add(file, &mut vec![identity(main)]);
    Ok(opening.config)
}

struct Opening<'a> {
    store: &'a mut Store,
    home: &'a Path,
    seen: HashSet<PathBuf>,
    config: Config,
}

impl Opening<'_> {
    /// `chain` holds this file and the ones that led to it.
    fn add(&mut self, file: OpenedFile, chain: &mut Vec<PathBuf>) {
        let (file_id, text) = (file.file_id.clone(), file.text.clone());
        self.seen.extend(chain.last().cloned());
        self.config.files.push(file);
        for line in text.lines().filter(|line| is_include(line)) {
            let mut skip = |reason| {
                let line = line.trim().to_owned();
                let skipped = Skipped { file_id: file_id.clone(), line, reason };
                if !self.config.skipped.contains(&skipped) {
                    self.config.skipped.push(skipped);
                }
            };
            let Some(paths) = included_files(line, self.home, Matching::Exact) else {
                skip(Reason::Unclear);
                continue;
            };
            let mut next = Vec::new();
            for path in paths {
                let target = identity(&path);
                if chain.contains(&target) {
                    skip(Reason::Loop);
                } else if self.seen.contains(&target) {
                    // Already open, so there is nothing to add.
                } else if chain.len() > MAX_DEPTH {
                    skip(Reason::TooDeep);
                } else {
                    match self.store.open(&path) {
                        Ok(file) => next.push((file, target)),
                        // A pattern such as `conf.d/*` also finds folders.
                        Err(Error::NotAFile) => {}
                        Err(_) => skip(Reason::Unreadable),
                    }
                }
            }
            for (file, target) in next {
                // An earlier file on the same line may have included this one.
                if self.seen.contains(&target) {
                    continue;
                }
                chain.push(target);
                self.add(file, chain);
                chain.pop();
            }
        }
    }
}

/// The same for every path and link that leads to a file.
fn identity(path: &Path) -> PathBuf {
    fs::canonicalize(path).unwrap_or_else(|_| path.to_owned())
}

pub fn is_include(line: &str) -> bool {
    let line = line.trim();
    // Quotes can be anywhere in a keyword, and what follows them needs no space.
    let plain = line.replace('"', "").to_lowercase();
    plain
        .strip_prefix("include")
        .is_some_and(|rest| rest.starts_with([' ', '\t', '=']) || line.starts_with('"'))
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Matching {
    /// The files that `ssh` reads.
    Exact,
    /// Also files that `ssh` might read on some systems.
    Broad,
}

/// Resolves the patterns of an `Include` line, or returns `None` if that depends on more than
/// the line itself.
pub fn included_files(line: &str, home: &Path, matching: Matching) -> Option<Vec<PathBuf>> {
    let (keyword, _) = line.trim().split_once([' ', '\t', '='])?;
    if !keyword.replace('"', "").eq_ignore_ascii_case("include") {
        return None;
    }
    let arguments = line.trim()[keyword.len()..].trim_start_matches([' ', '\t']);
    let arguments = arguments.strip_prefix('=').unwrap_or(arguments);
    // Escapes, other users' folders and variables are rare here, so do not guess.
    if arguments.contains(['$', '%', '\''])
        || ["\\ ", "\\\\", "\\\""].iter().any(|escape| arguments.contains(escape))
    {
        return None;
    }
    let escaped_home = PathBuf::from(glob::Pattern::escape(home.to_str()?));
    let exact = matching == Matching::Exact;
    let options = glob::MatchOptions {
        case_sensitive: exact,
        require_literal_separator: true,
        require_literal_leading_dot: exact,
    };
    let mut files = Vec::new();
    for argument in split_quoted(arguments)? {
        let pattern = if let Some(rest) = argument.strip_prefix("~/") {
            escaped_home.join(rest)
        } else if argument.starts_with('~') || (cfg!(windows) && argument.starts_with('/')) {
            // On Windows, `/c/file` is `C:\file` to the ssh of Git, but not to that of Windows.
            return None;
        } else {
            escaped_home.join(".ssh").join(&argument)
        };
        let found = glob::glob_with(pattern.to_str()?, options).ok()?.filter_map(|path| path.ok());
        // One spelling per file, as backups are kept by path.
        files.extend(found.map(|path| path.components().collect::<PathBuf>()));
    }
    Some(files)
}

fn split_quoted(text: &str) -> Option<Vec<String>> {
    let mut words = vec![String::new()];
    let mut quoted = false;
    for char in text.chars() {
        let word = words.last_mut()?;
        match char {
            '"' => quoted = !quoted,
            '#' if !quoted && word.is_empty() => break,
            ' ' | '\t' if !quoted => words.push(String::new()),
            _ => word.push(char),
        }
    }
    words.retain(|word| !word.is_empty());
    (!quoted).then_some(words)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Setup {
        home: tempfile::TempDir,
        store: Store,
    }

    impl Setup {
        fn new(files: &[(&str, &str)]) -> Self {
            let home = tempfile::tempdir().unwrap();
            for (name, text) in files {
                let path = home.path().join(".ssh").join(name);
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(path, text).unwrap();
            }
            let store = Store::new(home.path().join("backups"));
            Self { home, store }
        }

        fn open(&mut self) -> Config {
            let main = self.home.path().join(".ssh").join("config");
            open(&mut self.store, &main, self.home.path()).unwrap()
        }
    }

    fn texts(config: &Config) -> Vec<&str> {
        config.files.iter().map(|file| file.text.lines().next_back().unwrap_or("")).collect()
    }

    fn reasons(config: &Config) -> Vec<Reason> {
        config.skipped.iter().map(|skipped| skipped.reason).collect()
    }

    #[test]
    fn opens_included_files_in_reading_order() {
        let mut setup = Setup::new(&[
            ("config", "Include conf.d/*.conf last # note\ninclude=\"~/.ssh/my file\"\nHost main"),
            ("conf.d/b.conf", "Host b"),
            ("conf.d/a.conf", "Include deep\nHost a"),
            ("conf.d/.hidden.conf", "Host hidden"),
            ("conf.d/folder.conf/x", ""),
            ("deep", "Host deep"),
            ("last", "Host last"),
            ("my file", "Host space"),
        ]);
        let config = setup.open();
        let expected = ["Host main", "Host a", "Host deep", "Host b", "Host last", "Host space"];
        assert_eq!(texts(&config), expected);
        assert_eq!(config.skipped, []);
    }

    #[test]
    fn opens_a_file_once_and_under_one_id() {
        let mut setup = Setup::new(&[
            ("config", "Include a b\nInclude ~/.ssh/a\nHost main"),
            ("a", "Include b\nHost a"),
            ("b", "Host b"),
        ]);
        let first = setup.open();
        assert_eq!(texts(&first), ["Host main", "Host a", "Host b"]);
        fs::write(setup.home.path().join(".ssh/config"), "Include ~/.ssh/a\nHost main").unwrap();
        assert_eq!(first.files[1].file_id, setup.open().files[1].file_id);
    }

    #[test]
    fn saving_an_included_file_changes_only_that_file() {
        let mut setup = Setup::new(&[("config", "Include a\nHost main"), ("a", "Host a")]);
        let config = setup.open();
        let file = &config.files[1];
        setup.store.save(&file.file_id, "Host new", file.hash.as_deref()).unwrap();
        assert_eq!(texts(&setup.open()), ["Host main", "Host new"]);
        assert_eq!(setup.store.list_backups(&config.files[0].file_id).unwrap().len(), 0);
        assert_eq!(setup.store.list_backups(&file.file_id).unwrap().len(), 1);
    }

    #[test]
    fn stops_at_loops() {
        let mut setup = Setup::new(&[("config", "Include *"), ("a", "Include config\nHost a")]);
        let config = setup.open();
        assert_eq!(texts(&config), ["Include *", "Host a"]);
        assert_eq!(reasons(&config), [Reason::Loop, Reason::Loop]);
    }

    #[test]
    fn stops_where_ssh_does() {
        let mut files = vec![("config".to_owned(), "Include 1".to_owned())];
        files.extend((1..=20).map(|n| (n.to_string(), format!("Include {}", n + 1))));
        let files: Vec<_> = files.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        let config = Setup::new(&files).open();
        assert_eq!(config.files.len(), 1 + MAX_DEPTH);
        assert_eq!(reasons(&config), [Reason::TooDeep]);
    }

    #[test]
    fn reports_what_it_cannot_follow() {
        let mut setup = Setup::new(&[("config", "Include ${X}/a\nInclude gone\nInclude ~x/y")]);
        let config = setup.open();
        assert_eq!(config.files.len(), 1);
        assert_eq!(reasons(&config), [Reason::Unclear, Reason::Unclear]);
        assert_eq!(config.skipped[0].line, "Include ${X}/a");
    }

    #[cfg(windows)]
    #[test]
    fn does_not_guess_at_unix_paths_on_windows() {
        let config = Setup::new(&[("config", "Include /c/a")]).open();
        assert_eq!(reasons(&config), [Reason::Unclear]);
    }

    #[test]
    fn works_without_a_config() {
        let config = Setup::new(&[]).open();
        assert_eq!(config.files.len(), 1);
        assert_eq!(config.files[0].hash, None);
    }
}
