import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export type OpenedFile = {
  /** Identifies the file in later calls. The interface never sends paths. */
  fileId: string;
  /** For display only. */
  path: string;
  text: string;
  /** Null when the file does not exist yet. Pass it back when saving. */
  hash: string | null;
  /** Why the file can be viewed but not saved. */
  readOnly: "permissions" | "notUtf8" | null;
};

export type Backup = {
  id: string;
  /** Milliseconds since 1970. */
  createdAt: number;
  size: number;
  /** The file as it was before this app first changed it. Never deleted. */
  isOriginal: boolean;
};

/** What the calls below reject with. `conflict` means the file changed after it was opened. */
export type FileError =
  | {
      kind:
        | "conflict"
        | "readOnly"
        | "notUtf8"
        | "notAFile"
        | "brokenLink"
        | "unknownFile"
        | "unknownBackup"
        | "invalidHost"
        | "sshMissing"
        | "sshDirMissing"
        | "timedOut";
    }
  | { kind: "io"; message: string };

/** An `Include` line that could not be followed, or only in part. */
export type SkippedInclude = {
  fileId: string;
  line: string;
  reason: "unclear" | "unreadable" | "loop" | "tooDeep";
};

export type OpenedConfig = {
  /** The main file first, then all files it includes. */
  files: OpenedFile[];
  skipped: SkippedInclude[];
};

export function openConfig(): Promise<OpenedConfig> {
  return invoke("open_config");
}

/** Reads one of the files again. */
export function openFile(fileId: string): Promise<OpenedFile> {
  return invoke("open_file", { fileId });
}

/** Returns the hash to pass to the next save. */
export function saveConfig(
  fileId: string,
  text: string,
  openedHash: string | null,
): Promise<string> {
  return invoke("save_config", { fileId, text, openedHash });
}

/** Newest first. */
export function listBackups(fileId: string): Promise<Backup[]> {
  return invoke("list_backups", { fileId });
}

/** Returns the text of a backup. To restore it, save that text. */
export function readBackup(fileId: string, backupId: string): Promise<string> {
  return invoke("read_backup", { fileId, backupId });
}

/** The hash of what is on disk now. */
export function currentHash(fileId: string): Promise<string | null> {
  return invoke("current_hash", { fileId });
}

export type HostCheck =
  /** Checking would run commands, so it needs the user's consent. */
  | { kind: "runsCommands"; lines: string[] }
  | { kind: "accepted"; ssh: string; settings: [name: string, value: string][] }
  | { kind: "rejected"; ssh: string; message: string };

/** Asks the installed ssh how it reads this text for a host. Never connects or saves. */
export function checkHost(text: string, host: string, allowCommands: boolean): Promise<HostCheck> {
  return invoke("check_host", { text, host, allowCommands });
}

/** Returns a path to use for IdentityFile, or null when the user cancels. */
export function pickKeyFile(): Promise<string | null> {
  return invoke("pick_key_file");
}

/** Returns those of the IdentityFile values that certainly do not exist. */
export function missingKeyFiles(paths: string[]): Promise<string[]> {
  return invoke("missing_key_files", { paths });
}

/** Opens the user's `.ssh` folder in the system file manager. */
export function openSshDir(): Promise<void> {
  return invoke("open_ssh_dir");
}

/** Keeps the window open when the user closes it, and calls `ask` instead. Returns a cleanup. */
export function onCloseRequested(ask: () => void): () => void {
  const unlisten = getCurrentWindow().onCloseRequested((event) => {
    event.preventDefault();
    ask();
  });
  return () => void unlisten.then((stop) => stop());
}

export function closeWindow(): void {
  void getCurrentWindow().destroy();
}
