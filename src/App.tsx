import { useEffect, useRef, useState } from "react";

import { Button } from "./components/Button";
import { Notice } from "./components/Notice";
import { addBlock, addMatch, type ConfigDocument, plainAliases } from "./core/config";
import { activeBlock, activeFile, describeError, isDirty, useEditor } from "./editor/store";
import { BackupsDialog } from "./features/backups/BackupsDialog";
import { CheckDialog } from "./features/check/CheckDialog";
import { HostForm } from "./features/hosts/HostForm";
import { HostList } from "./features/hosts/HostList";
import { unusedAlias } from "./features/hosts/options";
import { useWarnings } from "./features/hosts/useWarnings";
import { RawView } from "./features/raw/RawView";
import { CloseGuard } from "./features/save/CloseGuard";
import { DiskChanges } from "./features/save/DiskChange";
import { SaveDialog } from "./features/save/SaveDialog";
import { openSshDir } from "./lib/tauri";

export function App() {
  const { files, loadError, load } = useEditor();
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
  return files.length > 0 ? <Editor /> : null;
}

function Editor() {
  const state = useEditor();
  const { files, past, future, invalidFields, edit, select, undo, redo } = state;
  const file = activeFile(state);
  const selected = activeBlock(state);
  const dirty = files.some(isDirty);
  const [dialog, setDialog] = useState<"save" | "check" | "backups" | null>(null);
  const [asText, setAsText] = useState(false);
  const [newId, setNewId] = useState("");
  const [openDirError, setOpenDirError] = useState("");
  const search = useRef<HTMLInputElement>(null);

  const warnings = useWarnings();
  const ownWarnings = warnings.get(file.fileId) ?? [];
  const canEdit = !file.readOnly;
  const canSave = dirty && invalidFields.size === 0;

  function add(
    change: (document: ConfigDocument) => { document: ConfigDocument; blockId: string },
  ) {
    let blockId = "";
    edit((current) => {
      const added = change(current);
      blockId = added.blockId;
      return added.document;
    });
    select(file.fileId, blockId);
    setNewId(blockId);
  }

  const addHost = () => add((current) => addBlock(current, [unusedAlias(current, "new-host")]));

  function openSave() {
    // Leaving the field stores what was typed in it.
    if (window.document.activeElement instanceof HTMLElement) window.document.activeElement.blur();
    if (useEditor.getState().invalidFields.size === 0) setDialog("save");
  }

  async function handleOpenSshDir() {
    try {
      setOpenDirError("");
      await openSshDir();
    } catch (thrown) {
      setOpenDirError(describeError(thrown));
    }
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
        <p className="mr-auto min-w-0 truncate text-sm" title={file.path}>
          {file.path}
          <output className="ml-2 text-neutral-600 dark:text-neutral-400">
            {dirty ? "Unsaved changes" : ""}
          </output>
        </p>
        <Button onClick={handleOpenSshDir}>Open .ssh</Button>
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
      {openDirError && (
        <Notice look="error">
          <div className="flex items-center gap-2">
            <p className="mr-auto min-w-0 break-words">{openDirError}</p>
            <Button onClick={() => setOpenDirError("")}>Dismiss</Button>
          </div>
        </Notice>
      )}
      {file.readOnly && (
        <Notice look="warning">
          {file.readOnly === "notUtf8"
            ? "This file is not valid UTF-8, so saving could damage it. You can only view it."
            : "This file is read-only. You can only view it."}
        </Notice>
      )}
      <DiskChanges onCompare={() => setDialog("save")} />
      {file.hash === null && (
        <Notice look="info">
          You do not have an SSH config yet. Saving creates it with the hosts you add here.
        </Notice>
      )}
      <div className="flex min-h-0 flex-1">
        <HostList
          selectedId={selected?.id ?? ""}
          warnings={warnings}
          onAddHost={addHost}
          onAddMatch={() => add((current) => addMatch(current, "host example.com"))}
          searchRef={search}
          canEdit={canEdit}
        />
        <main className="relative min-w-0 flex-1 overflow-y-auto p-6">
          {asText && <RawView key={file.fileId} warnings={ownWarnings} canEdit={canEdit} />}
          {!asText && selected && (
            <HostForm
              key={`${file.fileId} ${selected.id}`}
              block={selected}
              warnings={ownWarnings.filter((warning) => warning.blockId === selected.id)}
              canEdit={canEdit}
              isNew={selected.id === newId}
            />
          )}
        </main>
      </div>
      {dialog === "save" && <SaveDialog warnings={warnings} onClose={() => setDialog(null)} />}
      {dialog === "check" && (
        <CheckDialog
          initialHost={(selected && plainAliases(selected)[0]) ?? ""}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "backups" && <BackupsDialog file={file} onClose={() => setDialog(null)} />}
      <CloseGuard dirty={dirty} onReview={openSave} />
    </div>
  );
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
      // The text view handles some keys itself, such as the one for searching.
      if (event.defaultPrevented) return;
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
