import { create } from "zustand";

import {
  type ConfigDocument,
  GLOBAL_BLOCK_ID,
  parseConfig,
  replaceText,
  stringifyConfig,
} from "../core/config";
import {
  currentHash,
  type FileError,
  openConfig,
  type OpenedFile,
  openFile,
  saveConfig,
  type SkippedInclude,
} from "../lib/tauri";

const HISTORY_LIMIT = 200;

export type EditorFile = Omit<OpenedFile, "text"> & {
  document: ConfigDocument;
  /** The text on disk, as far as we know. */
  savedText: string;
  /** Another program changed the file since then. */
  changedOnDisk: boolean;
  /** `savedText` is another program's version, which the user has not decided about yet. */
  conflict: boolean;
};

/** The document of one file, together with the block that was selected at that time. */
type Step = { fileId: string; blockId: string | null; document: ConfigDocument };

/** Typing in one field: every keystroke is applied again to the document from before it. */
type Typing = { fileId: string; key: string; base: ConfigDocument; past: readonly Step[] };

type Change = (document: ConfigDocument) => ConfigDocument;

type EditorState = {
  /** The main config first, then the files it includes. Empty until loaded. */
  files: readonly EditorFile[];
  skipped: readonly SkippedInclude[];
  loadError: FileError | null;
  /** One history for all files, so that undo always reverts the latest change. */
  past: readonly Step[];
  future: readonly Step[];
  typing: Typing | null;
  /** Edits go to the file that is selected here. */
  selected: { fileId: string; blockId: string | null };
  /** Fields whose text cannot be stored in the document. They block saving. */
  invalidFields: ReadonlySet<string>;

  load: () => Promise<void>;
  /**
   * Applies a change as one undo step. Changes with the same `typingKey` in a row share a step,
   * so `change` always receives the document from before the first of them.
   */
  edit: (change: Change, typingKey?: string) => void;
  stopTyping: () => void;
  undo: () => void;
  redo: () => void;
  select: (fileId: string, blockId: string) => void;
  setInvalid: (field: string, invalid: boolean) => void;
  /**
   * Saves every changed file and returns the errors by file id. On a conflict, the version on
   * disk becomes the one to compare with, and the file is marked.
   */
  save: () => Promise<ReadonlyMap<string, unknown>>;
  checkDisk: () => Promise<void>;
  /** Reads a file again to compare with, but leaves the user's version in the editor. */
  readDisk: (fileId: string) => Promise<void>;
  /** Takes over the version last read from disk. Undo brings the user's version back. */
  discardChanges: (fileId: string) => void;
  /** Opens files that are included by now, and closes unchanged ones that no longer are. */
  followIncludes: () => Promise<void>;
};

const initialState = {
  files: [],
  skipped: [],
  loadError: null,
  past: [],
  future: [],
  typing: null,
  selected: { fileId: "", blockId: null },
  invalidFields: new Set<string>(),
};

export const useEditor = create<EditorState>()((set, get) => {
  function update(fileId: string, changes: Partial<EditorFile>) {
    set({
      files: get().files.map((file) => (file.fileId === fileId ? { ...file, ...changes } : file)),
    });
  }

  function change(fileId: string, apply: Change, typingKey?: string) {
    const { files, past, typing, selected } = get();
    const document = files.find((file) => file.fileId === fileId)?.document;
    if (!document) return;
    const isSameField = typing?.fileId === fileId && typing.key === typingKey;
    const before = isSameField ? typing : { base: document, past };
    const next = apply(before.base);
    const unchanged = stringifyConfig(next) === stringifyConfig(before.base);

    update(fileId, { document: unchanged ? before.base : next });
    set({
      typing:
        typingKey === undefined
          ? null
          : { fileId, key: typingKey, base: before.base, past: before.past },
    });
    if (unchanged) {
      set({ past: before.past });
      return;
    }
    const blockId = selected.fileId === fileId ? selected.blockId : null;
    const step = { fileId, blockId, document: before.base };
    set({ past: [...before.past, step].slice(-HISTORY_LIMIT), future: [] });
  }

  /** Puts back the document of a step, and returns the step that reverts this. */
  function restore(step: Step): Step {
    const { files, selected } = get();
    const document = files.find((file) => file.fileId === step.fileId)?.document ?? step.document;
    const stays = selected.fileId === step.fileId;
    update(step.fileId, { document: step.document });
    // Show what changed, if that is in another file.
    if (!stays) set({ selected: { fileId: step.fileId, blockId: step.blockId } });
    set({ typing: null });
    return { ...step, blockId: stays ? selected.blockId : step.blockId, document };
  }

  async function readFile(fileId: string): Promise<string> {
    const { text, ...file } = await openFile(fileId);
    update(fileId, { ...file, savedText: text, changedOnDisk: false });
    return text;
  }

  async function saveFile({ fileId, document, hash }: EditorFile) {
    const text = stringifyConfig(document);
    try {
      const newHash = await saveConfig(fileId, text, hash);
      update(fileId, { hash: newHash, savedText: text, changedOnDisk: false, conflict: false });
    } catch (error) {
      if (toFileError(error).kind !== "conflict") throw error;
      // Another program may have made exactly the same change.
      update(fileId, { conflict: (await readFile(fileId)) !== text });
    }
  }

  return {
    ...initialState,

    async load() {
      set(initialState);
      try {
        const { files, skipped } = await openConfig();
        set({
          files: files.map(toEditorFile),
          skipped,
          selected: { fileId: files[0]?.fileId ?? "", blockId: null },
        });
      } catch (error) {
        set({ loadError: toFileError(error) });
      }
    },

    edit: (apply, typingKey) => change(get().selected.fileId, apply, typingKey),

    stopTyping: () => set({ typing: null }),

    undo() {
      const step = get().past.at(-1);
      if (!step) return;
      const reverse = restore(step);
      set({ past: get().past.slice(0, -1), future: [reverse, ...get().future] });
    },

    redo() {
      const [step, ...rest] = get().future;
      if (!step) return;
      const reverse = restore(step);
      set({ past: [...get().past, reverse], future: rest });
    },

    select: (fileId, blockId) => set({ selected: { fileId, blockId } }),

    setInvalid(field, invalid) {
      const fields = new Set(get().invalidFields);
      if (invalid) fields.add(field);
      else fields.delete(field);
      set({ invalidFields: fields });
    },

    async save() {
      const errors = new Map<string, unknown>();
      set({ typing: null });
      for (const file of get().files.filter(isDirty)) {
        try {
          // One after the other, so that a failure is easy to understand.
          // oxlint-disable-next-line no-await-in-loop
          await saveFile(file);
        } catch (error) {
          errors.set(file.fileId, error);
        }
      }
      // The files themselves are saved, so a problem here must not look like a failed save.
      await get()
        .followIncludes()
        .catch(() => undefined);
      return errors;
    },

    async checkDisk() {
      await Promise.all(
        get().files.map(async (file) => {
          const hash = await currentHash(file.fileId).catch(() => undefined);
          // If the file cannot be read now, saving or reloading will say so. A save or reload in
          // the meantime makes this answer outdated.
          const now = get().files.find((candidate) => candidate.fileId === file.fileId);
          if (hash === undefined || now?.hash !== file.hash) return;
          const changedOnDisk = hash !== file.hash;
          if (now.changedOnDisk !== changedOnDisk) update(file.fileId, { changedOnDisk });
        }),
      );
    },

    async readDisk(fileId) {
      const text = await readFile(fileId);
      const file = get().files.find((candidate) => candidate.fileId === fileId);
      update(fileId, { conflict: file !== undefined && stringifyConfig(file.document) !== text });
    },

    discardChanges(fileId) {
      const file = get().files.find((candidate) => candidate.fileId === fileId);
      if (!file) return;
      change(fileId, (document) => replaceText(document, file.savedText));
      update(fileId, { conflict: false });
    },

    async followIncludes() {
      const opened = await openConfig();
      const { files, past, future, selected } = get();
      const known = new Map(files.map((file) => [file.fileId, file]));
      const included = new Set(opened.files.map((file) => file.fileId));
      const kept = files.filter((file) => !included.has(file.fileId) && isDirty(file));
      const next = [
        ...opened.files.map((file) => known.get(file.fileId) ?? toEditorFile(file)),
        ...kept,
      ];
      const isOpen = (fileId: string) => next.some((file) => file.fileId === fileId);
      set({ skipped: opened.skipped });
      if (next.length === files.length && files.every((file) => isOpen(file.fileId))) return;
      set({
        files: next,
        past: past.filter((step) => isOpen(step.fileId)),
        future: future.filter((step) => isOpen(step.fileId)),
        typing: null,
        selected: isOpen(selected.fileId)
          ? selected
          : { fileId: next[0]?.fileId ?? "", blockId: null },
      });
    },
  };
});

function toEditorFile({ text, ...file }: OpenedFile): EditorFile {
  const document = parseConfig(text);
  return { ...file, document, savedText: text, changedOnDisk: false, conflict: false };
}

export function isDirty(file: EditorFile): boolean {
  return stringifyConfig(file.document) !== file.savedText;
}

/** The file with the selected block. Only call this once the config is loaded. */
export function activeFile({ files, selected }: EditorState): EditorFile {
  const file = files.find((candidate) => candidate.fileId === selected.fileId);
  if (!file) throw new Error("No file is open");
  return file;
}

/** The selected block. Falls back to another one, as undo can make a block disappear. */
export function activeBlock(state: EditorState) {
  const { blocks } = activeFile(state).document;
  return (
    blocks.find((block) => block.id === state.selected.blockId) ??
    blocks.find((block) => block.kind === "host") ??
    blocks.find((block) => block.id === GLOBAL_BLOCK_ID)
  );
}

/** A short name for an included file. */
export function fileName(file: Pick<EditorFile, "path">): string {
  return file.path.split(/[\\/]/).at(-1) ?? file.path;
}

function toFileError(error: unknown): FileError {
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
    case "sshDirMissing":
      return "The .ssh folder does not exist yet.";
    case "timedOut":
      return "ssh did not answer within 5 seconds.";
    case "io":
      return found.message;
  }
}
