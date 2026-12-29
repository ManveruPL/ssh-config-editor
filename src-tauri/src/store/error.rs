use std::io;

use serde::Serialize;

pub type Result<T> = std::result::Result<T, Error>;

/// Every way a command can fail. Sent to the interface as `{ kind: "conflict" }` and so on.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Error {
    /// The file changed after it was opened.
    Conflict,
    ReadOnly,
    NotUtf8,
    NotAFile,
    /// The config is a link to a file that does not exist.
    BrokenLink,
    UnknownFile,
    UnknownBackup,
    /// Not something `ssh` accepts as a host name.
    InvalidHost,
    SshMissing,
    SshDirMissing,
    TimedOut,
    Io {
        message: String,
    },
}

impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        Self::Io { message: error.to_string() }
    }
}
