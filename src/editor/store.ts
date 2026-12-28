import { create } from "zustand";

import { type ConfigDocument, parseConfig, replaceText, stringifyConfig } from "../core/config";
import { currentHash, type FileError, openConfig, type OpenedFile, saveConfig } from "../lib/tauri";

const HISTORY_LIMIT = 200;

/** Typing in one field: every keystroke is applied again to the document from before it. */
type Typing = { key: string; base: ConfigDocument; past: readonly ConfigDocument[] };

type EditorState = {
  file: Omit<OpenedFile, "text"> | null;
  loadError: FileError | null;
  /** The text on disk, as far as we know. */
  savedText: string;
  /** Another program changed the file since then. */
  changedOnDisk: boolean;
  document: ConfigDocument;
  past: readonly ConfigDocument[];
  future: readonly ConfigDocument[];
  typing: Typing | null;
  selectedId: string | null;
  /** Fields whose text cannot be stored in the document. They block saving. */
  invalidFields: ReadonlySet<string>;

  load: () => Promise<void>;
  /**
   * Applies a change as one undo step. Changes with the same `typingKey` in a row share a step,
   * so `change` always receives the document from before the first of them.
   */
  edit: (change: (document: ConfigDocument) => ConfigDocument, typingKey?: string) => void;
  stopTyping: () => void;
  undo: () => void;
  redo: () => void;
  select: (blockId: string) => void;
  setInvalid: (field: string, invalid: boolean) => void;
  /** On a conflict, the version on disk becomes the one to compare with. */
  save: () => Promise<"saved" | "conflict">;
  checkDisk: () => Promise<void>;
  /** Reads the file again to compare with, but leaves the user's version in the editor. */
  readDisk: () => Promise<void>;
  /** Takes over the version last read from disk. Undo brings the user's version back. */
  discardChanges: () => void;
};

const empty = parseConfig("");

const initialState = {
  file: null,
  loadError: null,
  savedText: "",
  changedOnDisk: false,
  document: empty,
  past: [],
  future: [],
  typing: null,
  selectedId: null,
  invalidFields: new Set<string>(),
};

export const useEditor = create<EditorState>()((set, get) => {
  async function openFile() {
    const { text, ...file } = await openConfig();
    set({ file, savedText: text, changedOnDisk: false });
    return text;
  }

  return {
    ...initialState,

    async load() {
      set(initialState);
      try {
        set({ document: parseConfig(await openFile()) });
      } catch (error) {
        set({ loadError: toFileError(error) });
      }
    },

    edit(change, typingKey) {
      const { document, past, typing } = get();
      const continued = typingKey !== undefined && typing?.key === typingKey ? typing : null;
      const before = continued ?? { base: document, past };
      const next = change(before.base);
      const nextTyping =
        typingKey === undefined ? null : { key: typingKey, base: before.base, past: before.past };

      if (stringifyConfig(next) === stringifyConfig(before.base)) {
        set({ document: before.base, past: before.past, typing: nextTyping });
        return;
      }
      set({
        document: next,
        past: [...before.past, before.base].slice(-HISTORY_LIMIT),
        future: [],
        typing: nextTyping,
      });
    },

    stopTyping: () => set({ typing: null }),

    undo() {
      const { document, past, future } = get();
      const previous = past.at(-1);
      if (!previous) return;
      set({
        document: previous,
        past: past.slice(0, -1),
        future: [document, ...future],
        typing: null,
      });
    },

    redo() {
      const { document, past, future } = get();
      const [next, ...rest] = future;
      if (!next) return;
      set({ document: next, past: [...past, document], future: rest, typing: null });
    },

    select: (selectedId) => set({ selectedId }),

    setInvalid(field, invalid) {
      const fields = new Set(get().invalidFields);
      if (invalid) fields.add(field);
      else fields.delete(field);
      set({ invalidFields: fields });
    },

    async save() {
      const { file, document } = get();
      if (!file) throw new Error("No file is open");
      const text = stringifyConfig(document);
      try {
        const hash = await saveConfig(file.fileId, text, file.hash);
        set({ file: { ...file, hash }, savedText: text, changedOnDisk: false, typing: null });
        return "saved";
      } catch (error) {
        if (toFileError(error).kind !== "conflict") throw error;
        // Another program may have made exactly the same change.
        return (await openFile()) === text ? "saved" : "conflict";
      }
    },

    async checkDisk() {
      const { file } = get();
      if (!file) return;
      const hash = await currentHash(file.fileId);
      // A save or reload in the meantime makes this answer outdated.
      if (get().file === file) set({ changedOnDisk: hash !== file.hash });
    },

    async readDisk() {
      await openFile();
    },

    discardChanges() {
      const { edit, savedText } = get();
      edit((document) => replaceText(document, savedText));
    },
  };
});

export function isDirty({ document, savedText }: EditorState): boolean {
  return stringifyConfig(document) !== savedText;
}

export function useIsDirty(): boolean {
  return useEditor(isDirty);
}

export function toFileError(error: unknown): FileError {
  if (typeof error === "object" && error !== null && "kind" in error) return error as FileError;
  return { kind: "io", message: error instanceof Error ? error.message : String(error) };
}

export function describeError(error: unknown): string {
  const found = toFileError(error);
  switch (found.kind) {
    case "conflict":
      return "Another program changed the file after you opened it.";
    case "readOnly":
      return "The file is read-only.";
    case "notUtf8":
      return "The file is not valid UTF-8 text.";
    case "notAFile":
      return "There is a folder where the config file should be.";
    case "brokenLink":
      return "The config is a link to a file that does not exist.";
    case "unknownFile":
    case "unknownBackup":
      return "That file is no longer available.";
    case "invalidHost":
      return "Enter a single host name.";
    case "sshMissing":
      return "The ssh program was not found on this computer.";
    case "timedOut":
      return "ssh did not answer within 5 seconds.";
    case "io":
      return found.message;
  }
}
