import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "./components/Button";
import { Notice } from "./components/Notice";
import { addBlock, type Block, findWarnings, lineArguments } from "./core/config";
import { describeError, useEditor, useIsDirty } from "./editor/store";
import { BackupsDialog } from "./features/backups/BackupsDialog";
import { CheckDialog } from "./features/check/CheckDialog";
import { HostForm } from "./features/hosts/HostForm";
import { HostList } from "./features/hosts/HostList";
import { unusedAlias } from "./features/hosts/options";
import { useMissingKeyFiles } from "./features/hosts/useMissingKeyFiles";
import { RawView } from "./features/raw/RawView";
import { CloseGuard } from "./features/save/CloseGuard";
import { DiskChange } from "./features/save/DiskChange";
import { SaveDialog } from "./features/save/SaveDialog";

export function App() {
  const { file, loadError, load } = useEditor();
  useEffect(() => void load(), [load]);

  if (loadError) {
    return (
      <main className="flex h-screen flex-col items-center justify-center gap-4 p-8">
        <h1 className="text-xl font-semibold">Could not open the SSH config</h1>
        <Notice look="error">{describeError(loadError)}</Notice>
        <Button onClick={load}>Try again</Button>
      </main>
    );
  }
  return file ? <Editor /> : null;
}

function Editor() {
  const { file, document, past, future, invalidFields, selectedId, edit, select, undo, redo } =
    useEditor();
  const dirty = useIsDirty();
  const [dialog, setDialog] = useState<"save" | "compare" | "check" | "backups" | null>(null);
  const [asText, setAsText] = useState(false);
  const [newId, setNewId] = useState("");
  const search = useRef<HTMLInputElement>(null);

  const missingKeys = useMissingKeyFiles(document);
  const warnings = useMemo(
    () => [...findWarnings(document), ...missingKeys],
    [document, missingKeys],
  );
  const canEdit = !file?.readOnly;
  const canSave = canEdit && dirty && invalidFields.size === 0;
  // The selected block can disappear through undo.
  const selected =
    document.blocks.find((block) => block.id === selectedId) ??
    document.blocks.find((block) => block.kind === "host") ??
    document.blocks[0];

  function addHost() {
    let blockId = "";
    edit((current) => {
      const added = addBlock(current, [unusedAlias(current, "new-host")]);
      blockId = added.blockId;
      return added.document;
    });
    select(blockId);
    setNewId(blockId);
  }

  function openSave() {
    // Leaving the field stores what was typed in it.
    if (window.document.activeElement instanceof HTMLElement) window.document.activeElement.blur();
    const state = useEditor.getState();
    if (canEdit && state.invalidFields.size === 0) setDialog("save");
  }

  useShortcuts(dialog === null, {
    s: () => dirty && openSave(),
    z: undo,
    "shift+z": redo,
    y: redo,
    n: () => canEdit && addHost(),
    f: () => search.current?.focus(),
  });

  useEffect(() => {
    window.addEventListener("keydown", preventReload);
    return () => window.removeEventListener("keydown", preventReload);
  }, []);

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center gap-2 border-b border-neutral-200 px-4 py-2 dark:border-neutral-700">
        <h1 className="sr-only">SSH Config Editor</h1>
        <p className="mr-auto min-w-0 truncate text-sm" title={file?.path}>
          {file?.path}
          <output className="ml-2 text-neutral-600 dark:text-neutral-400">
            {dirty ? "Unsaved changes" : ""}
          </output>
        </p>
        <Button onClick={() => setAsText(!asText)}>
          {asText ? "Edit as form" : "Edit as text"}
        </Button>
        <Button onClick={() => setDialog("check")}>Check</Button>
        <Button onClick={undo} disabled={past.length === 0}>
          Undo
        </Button>
        <Button onClick={redo} disabled={future.length === 0}>
          Redo
        </Button>
        <Button onClick={() => setDialog("backups")} disabled={!canEdit}>
          Backups
        </Button>
        <Button look="primary" onClick={openSave} disabled={!canSave}>
          Save
        </Button>
      </header>
      {file?.readOnly && (
        <Notice look="warning">
          {file.readOnly === "notUtf8"
            ? "This file is not valid UTF-8, so saving could damage it. You can only view it."
            : "This file is read-only. You can only view it."}
        </Notice>
      )}
      <DiskChange dirty={dirty} onCompare={() => setDialog("compare")} />
      {file?.hash === null && (
        <Notice look="info">
          You do not have an SSH config yet. Saving creates it with the hosts you add here.
        </Notice>
      )}
      <div className="flex min-h-0 flex-1">
        <HostList
          selectedId={selected?.id ?? ""}
          warnings={warnings}
          onAdd={addHost}
          searchRef={search}
          canEdit={canEdit}
        />
        <main className="relative min-w-0 flex-1 overflow-y-auto p-6">
          {asText && <RawView warnings={warnings} canEdit={canEdit} />}
          {!asText && selected && (
            <HostForm
              key={selected.id}
              block={selected}
              warnings={warnings.filter((warning) => warning.blockId === selected.id)}
              canEdit={canEdit}
              isNew={selected.id === newId}
            />
          )}
        </main>
      </div>
      {(dialog === "save" || dialog === "compare") && (
        <SaveDialog
          warnings={warnings}
          changedOnDisk={dialog === "compare"}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "check" && (
        <CheckDialog initialHost={plainAlias(selected)} onClose={() => setDialog(null)} />
      )}
      {dialog === "backups" && file && (
        <BackupsDialog fileId={file.fileId} onClose={() => setDialog(null)} />
      )}
      <CloseGuard dirty={dirty} onReview={openSave} />
    </div>
  );
}

/** A name to check the block with. Patterns such as `web-*` do not say which host to use. */
function plainAlias(block: Block | undefined): string {
  if (block?.kind !== "host" || !block.header) return "";
  return lineArguments(block.header).find((name) => !/[*?!]/.test(name)) ?? "";
}

/** The browser's reload keys would throw away unsaved changes. */
function preventReload(event: KeyboardEvent) {
  const reload = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "r";
  if (reload || event.key === "F5") event.preventDefault();
}

function useShortcuts(enabled: boolean, shortcuts: Record<string, () => void>) {
  const latest = useRef(shortcuts);
  useEffect(() => {
    latest.current = shortcuts;
  });
  useEffect(() => {
    if (!enabled) return undefined;
    function handleKey(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const action = latest.current[`${event.shiftKey ? "shift+" : ""}${event.key.toLowerCase()}`];
      if (!action) return;
      // Other text boxes, such as the search, keep their own undo.
      const inOwnInput =
        event.target instanceof HTMLInputElement && event.target.dataset["undo"] !== "document";
      if (inOwnInput && (action === latest.current["z"] || action === latest.current["y"])) return;
      event.preventDefault();
      action();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [enabled]);
}
