import { invoke } from "@tauri-apps/api/core";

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
        | "unknownBackup";
    }
  | { kind: "io"; message: string };

export function openConfig(): Promise<OpenedFile> {
  return invoke("open_config");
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
