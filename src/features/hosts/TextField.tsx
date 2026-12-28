import { useEffect, useId, useState } from "react";

import { type ConfigDocument, ConfigEditError } from "../../core/config";
import { activeFile, useEditor } from "../../editor/store";

type Props = {
  label: string;
  /** Identifies the field across renders. Typing in it counts as one undo step. */
  fieldKey: string;
  read: (document: ConfigDocument) => string;
  write: (document: ConfigDocument, text: string) => ConfigDocument;
  /** Rows wait until the user leaves the field before an empty text removes them. */
  removeOnBlur?: boolean;
  placeholder?: string;
  hideLabel?: boolean;
  autoSelect?: boolean;
};

/** What the user typed, for as long as the document still holds what that produced. */
type Draft = { text: string; result: string; error?: string };

export function TextField({
  label,
  fieldKey,
  read,
  write,
  removeOnBlur = false,
  placeholder,
  hideLabel = false,
  autoSelect = false,
}: Props) {
  const id = useId();
  const value = useEditor((state) => read(activeFile(state).document));
  const [draft, setDraft] = useState<Draft | null>(null);
  // Undo, redo and other outside changes win over a draft.
  const current = draft?.result === value ? draft : null;
  const error = current?.error;

  useEffect(() => {
    if (!error) return undefined;
    useEditor.getState().setInvalid(fieldKey, true);
    return () => useEditor.getState().setInvalid(fieldKey, false);
  }, [error, fieldKey]);

  function commit(text: string) {
    const { edit } = useEditor.getState();
    let problem: string | undefined;
    try {
      edit((document) => write(document, text), fieldKey);
    } catch (thrown) {
      if (!(thrown instanceof ConfigEditError)) throw thrown;
      problem = thrown.message;
      // Drop what the earlier keystrokes stored, such as "2200" on the way to "220000".
      edit((document) => document, fieldKey);
    }
    setDraft({ text, result: read(activeFile(useEditor.getState()).document), error: problem });
  }

  function handleChange(text: string) {
    if (removeOnBlur && text.trim() === "") setDraft({ text, result: value });
    else commit(text);
  }

  function handleBlur() {
    if (current && !error) {
      if (removeOnBlur && value !== "" && current.text.trim() === "") commit("");
      setDraft(null);
    }
    useEditor.getState().stopTyping();
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <label htmlFor={id} className={hideLabel ? "sr-only" : "text-sm font-medium"}>
        {label}
      </label>
      <input
        id={id}
        data-undo="document"
        value={current?.text ?? value}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        ref={autoSelect ? selectAll : undefined}
        onChange={(event) => handleChange(event.target.value)}
        onBlur={handleBlur}
        className="w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-sm placeholder:font-sans placeholder:text-neutral-500 disabled:opacity-60 aria-invalid:border-red-600 dark:border-neutral-600 dark:bg-neutral-800 dark:placeholder:text-neutral-400"
      />
      {error && (
        <p id={`${id}-error`} className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

function selectAll(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}
