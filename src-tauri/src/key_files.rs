//! Finds out whether key files exist. Their content is never read.

use std::path::{MAIN_SEPARATOR_STR, Path, PathBuf};

/// Returns the paths that `ssh` would not find. Leaves out those it cannot judge.
pub fn missing(paths: Vec<String>, home: &Path) -> Vec<String> {
    paths
        .into_iter()
        .filter(|path| resolve(path, home).is_some_and(|file| !exists(&file)))
        .collect()
}

/// With the public key alone, `ssh` can still use a private key held by an agent.
fn exists(file: &Path) -> bool {
    let mut public = file.as_os_str().to_owned();
    public.push(".pub");
    file.exists() || Path::new(&public).exists()
}

fn resolve(path: &str, home: &Path) -> Option<PathBuf> {
    let home_text = home.to_str()?;
    // "%%" is a percent sign and "%d" the home folder. Others depend on the connection.
    let path = path.replace("%%", "\0").replace("%d", home_text);
    if path.contains(['%', '$']) {
        return None;
    }
    let path = path.replace('\0', "%");
    let path = match path.strip_prefix("~/") {
        Some(rest) => home.join(rest),
        None => PathBuf::from(path),
    };
    // A relative path depends on the folder that ssh is started from.
    path.is_absolute().then_some(path)
}

/// Writes a chosen path the way `IdentityFile` expects it, relative to the home folder if inside.
pub fn to_option(file: &Path, home: &Path) -> Option<String> {
    let text = match file.strip_prefix(home) {
        Ok(inside) => format!("~/{}", inside.to_str()?.replace(MAIN_SEPARATOR_STR, "/")),
        Err(_) => file.to_str()?.to_owned(),
    };
    Some(text.replace('%', "%%"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_only_files_that_are_certainly_missing() {
        let home = tempfile::tempdir().unwrap();
        for name in ["key", "100%", "agent.pub"] {
            std::fs::write(home.path().join(name), "").unwrap();
        }
        let absolute = home.path().join("gone").display().to_string();
        let paths = [
            "~/key", "%d/key", "~/100%%", "~/agent", "~/gone", &absolute, "~/%h", "${KEY}", "key2",
            "none",
        ];
        let result = missing(paths.map(str::to_owned).to_vec(), home.path());
        assert_eq!(result, ["~/gone", &absolute]);
    }

    #[test]
    fn writes_paths_for_the_config() {
        let home = tempfile::tempdir().unwrap();
        let inside = home.path().join(".ssh").join("my 100% key");
        assert_eq!(to_option(&inside, home.path()).unwrap(), "~/.ssh/my 100%% key");
        let outside = home.path().parent().unwrap().join("key");
        assert_eq!(to_option(&outside, home.path()).unwrap(), outside.display().to_string());
    }
}
