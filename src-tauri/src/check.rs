//! Asks the installed `ssh` how it reads a config, without connecting anywhere.

use std::collections::HashSet;
use std::ffi::OsStr;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::store::{Error, Result};

const TIME_LIMIT: Duration = Duration::from_secs(5);
/// The same limit as in OpenSSH.
const MAX_INCLUDE_DEPTH: usize = 16;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Check {
    /// `ssh` would run commands to evaluate this config, so the user has to agree first.
    RunsCommands {
        lines: Vec<String>,
    },
    Accepted {
        ssh: String,
        settings: Vec<(String, String)>,
    },
    /// `ssh` refuses the config, for the reasons it gives.
    Rejected {
        ssh: String,
        message: String,
    },
}

pub fn check(text: &str, host: &str, allow_commands: bool, home: &Path) -> Result<Check> {
    if host.is_empty() || host.starts_with('-') || host.contains(char::is_whitespace) {
        return Err(Error::InvalidHost);
    }
    if !allow_commands {
        let lines = lines_that_run_commands(text, home);
        if !lines.is_empty() {
            return Ok(Check::RunsCommands { lines });
        }
    }
    let ssh = find_ssh(std::env::var_os("PATH").as_deref()).ok_or(Error::SshMissing)?;

    // Only the current user can open this folder. Running inside it keeps its path, which ssh would
    // print with escapes, out of the error messages.
    let folder = tempfile::Builder::new().prefix("ssh-config-editor-").tempdir()?;
    fs::write(folder.path().join("config"), text)?;

    let mut command = Command::new(&ssh);
    command.current_dir(folder.path()).args(["-G", "-F", "config", "--", host]);
    let output = run(command, TIME_LIMIT)?;

    let ssh = ssh.display().to_string();
    if output.success {
        return Ok(Check::Accepted { ssh, settings: parse_settings(&output.stdout) });
    }
    let message = output.stderr.trim().replace("\r\n", "\n");
    Ok(Check::Rejected { ssh, message })
}

fn parse_settings(output: &str) -> Vec<(String, String)> {
    output
        .lines()
        .filter(|line| !line.is_empty())
        .map(|line| {
            let (name, value) = line.split_once(' ').unwrap_or((line, ""));
            (name.to_owned(), value.to_owned())
        })
        .collect()
}

/// The first `ssh` on the path, which is also the one a terminal would use.
fn find_ssh(path: Option<&OsStr>) -> Option<PathBuf> {
    let name = if cfg!(windows) { "ssh.exe" } else { "ssh" };
    std::env::split_paths(path?)
        .filter(|folder| folder.is_absolute())
        .map(|folder| folder.join(name))
        .find(|candidate| candidate.is_file())
}

/// Finds `Match exec` in the config and the files it includes. Errs on the side of asking.
fn lines_that_run_commands(text: &str, home: &Path) -> Vec<String> {
    let mut found = Vec::new();
    scan(text, home, 0, &mut HashSet::new(), &mut found);
    found
}

fn scan(
    text: &str,
    home: &Path,
    depth: usize,
    seen: &mut HashSet<PathBuf>,
    found: &mut Vec<String>,
) {
    for line in text.lines().map(str::trim) {
        // Quotes can be anywhere in a keyword, and none of these checks need them.
        let plain = line.replace(['"', '\''], "").to_lowercase();
        if plain.starts_with("match") && plain.contains("exec") {
            found.push(line.to_owned());
        } else if let Some(rest) = plain.strip_prefix("include")
            && rest.starts_with([' ', '\t', '='])
            && depth < MAX_INCLUDE_DEPTH
        {
            match included_files(line, home) {
                Some(files) => {
                    for file in files {
                        if !seen.insert(file.clone()) {
                            continue;
                        }
                        // An unreadable file stops ssh as well, so it cannot run anything.
                        if let Ok(bytes) = fs::read(&file) {
                            let text = String::from_utf8_lossy(&bytes);
                            scan(&text, home, depth + 1, seen, found);
                        }
                    }
                }
                None => found.push(line.to_owned()),
            }
        }
    }
}

/// Resolves the patterns of an `Include` line, or returns `None` if that depends on more than
/// the line itself.
fn included_files(line: &str, home: &Path) -> Option<Vec<PathBuf>> {
    let arguments = line.trim_start_matches(|c: char| c != ' ' && c != '\t' && c != '=');
    let arguments = arguments.trim_start_matches([' ', '\t', '=']);
    // Escapes, other users' folders and variables are rare here, so do not guess.
    if arguments.contains(['$', '%', '\'']) || arguments.contains("\\ ") {
        return None;
    }
    let mut files = Vec::new();
    for pattern in split_quoted(arguments) {
        let pattern = if let Some(rest) = pattern.strip_prefix("~/") {
            home.join(rest)
        } else if pattern.starts_with('~') {
            return None;
        } else {
            home.join(".ssh").join(&pattern)
        };
        let options = glob::MatchOptions { require_literal_separator: true, ..Default::default() };
        files
            .extend(glob::glob_with(pattern.to_str()?, options).ok()?.filter_map(|path| path.ok()));
    }
    Some(files)
}

fn split_quoted(text: &str) -> Vec<String> {
    let mut words = vec![String::new()];
    let mut quoted = false;
    for char in text.chars() {
        match char {
            '"' => quoted = !quoted,
            ' ' | '\t' if !quoted => words.push(String::new()),
            _ => words.last_mut().expect("there is always a word").push(char),
        }
    }
    words.retain(|word| !word.is_empty());
    words
}

struct Output {
    success: bool,
    stdout: String,
    stderr: String,
}

fn run(mut command: Command, limit: Duration) -> Result<Output> {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::os::windows::process::CommandExt::creation_flags(&mut command, CREATE_NO_WINDOW);
    }
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let deadline = Instant::now() + limit;
    let mut child = command.spawn()?;
    let stdout = read_in_background(child.stdout.take());
    let stderr = read_in_background(child.stderr.take());

    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if Instant::now() >= deadline {
            child.kill()?;
            child.wait()?;
            return Err(Error::TimedOut);
        }
        thread::sleep(Duration::from_millis(10));
    };
    // A command that ssh started can outlive it and keep its output open, so do not wait forever.
    let text = |output: mpsc::Receiver<String>| {
        let left = deadline.saturating_duration_since(Instant::now());
        output.recv_timeout(left).map_err(|_| Error::TimedOut)
    };
    Ok(Output { success: status.success(), stdout: text(stdout)?, stderr: text(stderr)? })
}

fn read_in_background(pipe: Option<impl Read + Send + 'static>) -> mpsc::Receiver<String> {
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let read: io::Result<_> = pipe.map_or(Ok(0), |mut pipe| pipe.read_to_end(&mut bytes));
        if read.is_ok() {
            let _ = sender.send(String::from_utf8_lossy(&bytes).into_owned());
        }
    });
    receiver
}

#[cfg(test)]
mod tests {
    use super::*;

    fn home() -> tempfile::TempDir {
        let home = tempfile::tempdir().unwrap();
        fs::create_dir_all(home.path().join(".ssh/conf.d")).unwrap();
        home
    }

    fn has_ssh() -> bool {
        find_ssh(std::env::var_os("PATH").as_deref()).is_some()
    }

    #[test]
    fn finds_commands_in_the_config() {
        let home = home();
        for line in
            ["Match exec \"x\"", "  match host a EXEC x", "\"Match\" \"exec\" x", "Match=exec x"]
        {
            assert_eq!(lines_that_run_commands(line, home.path()), [line.trim()]);
        }
        for line in ["Match host a", "# Match exec x", "Host exec", "ProxyCommand exec x"] {
            assert!(lines_that_run_commands(line, home.path()).is_empty(), "{line}");
        }
    }

    #[test]
    fn finds_commands_in_included_files() {
        let home = home();
        let ssh = home.path().join(".ssh");
        fs::write(ssh.join("conf.d/one.conf"), "Include \"deep file\"\n").unwrap();
        fs::write(ssh.join("deep file"), "Include conf.d/*\nMatch exec deep\n").unwrap();
        let absolute = format!("Include \"{}\"", ssh.join("deep file").display());
        for text in ["Include conf.d/*.conf", "include = ~/.ssh/conf.d/one.conf", &absolute] {
            assert_eq!(lines_that_run_commands(text, home.path()), ["Match exec deep"], "{text}");
        }
        assert!(lines_that_run_commands("Include missing/*", home.path()).is_empty());
    }

    #[test]
    fn asks_when_it_cannot_tell_what_is_included() {
        let home = home();
        for line in ["Include ${DIR}/x", "Include %d/x", "Include ~other/x", "Include a\\ b"] {
            assert_eq!(lines_that_run_commands(line, home.path()), [line]);
        }
    }

    #[test]
    fn rejects_names_that_are_not_hosts() {
        for host in ["", "-oProxyCommand=x", "a b"] {
            assert_eq!(check("", host, true, Path::new("/")), Err(Error::InvalidHost));
        }
    }

    #[test]
    fn reports_settings_and_errors_from_ssh() {
        if !has_ssh() {
            return;
        }
        let home = home();
        let Check::Accepted { settings, ssh } =
            check("Host ż a\n  HostName b.example\n  Port 5\n", "a", false, home.path()).unwrap()
        else {
            panic!("ssh should accept this");
        };
        assert!(Path::new(&ssh).is_absolute());
        for (name, value) in [("hostname", "b.example"), ("port", "5")] {
            assert!(settings.contains(&(name.to_owned(), value.to_owned())), "{settings:?}");
        }

        let Check::Rejected { message, .. } =
            check("Port 5\nProt 5\n", "a", false, home.path()).unwrap()
        else {
            panic!("ssh should reject this");
        };
        assert!(message.starts_with("config: line 2: Bad configuration option: prot"), "{message}");
    }

    #[test]
    fn runs_commands_only_when_allowed() {
        if !has_ssh() {
            return;
        }
        let home = home();
        let marker = home.path().join("marker");
        let text = format!("Match exec \"echo x > {}\"\n  User u\n", marker.display());
        let asked = check(&text, "a", false, home.path()).unwrap();
        assert!(matches!(asked, Check::RunsCommands { .. }), "{asked:?}");
        assert!(!marker.exists());
    }

    #[test]
    fn stops_a_program_that_hangs() {
        let command = if cfg!(windows) {
            let mut command = Command::new("ping");
            command.args(["-n", "30", "127.0.0.1"]);
            command
        } else {
            let mut command = Command::new("sleep");
            command.arg("30");
            command
        };
        let start = Instant::now();
        assert!(matches!(run(command, Duration::from_millis(300)), Err(Error::TimedOut)));
        assert!(start.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn only_searches_absolute_folders_for_ssh() {
        assert_eq!(find_ssh(None), None);
        assert_eq!(find_ssh(Some(OsStr::new("."))), None);
    }
}
