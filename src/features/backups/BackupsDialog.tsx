import { useEffect, useState } from "react";

import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { Notice } from "../../components/Notice";
import { replaceText } from "../../core/config";
import { describeError, type EditorFile, useEditor } from "../../editor/store";
import { type Backup, listBackups, readBackup } from "../../lib/tauri";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

/** Loads an older version into the editor. The user still reviews and saves it as usual. */
export function BackupsDialog({ file, onClose }: { file: EditorFile; onClose: () => void }) {
  const { fileId } = file;
  const edit = useEditor((state) => state.edit);
  const [backups, setBackups] = useState<Backup[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    listBackups(fileId).then(setBackups, (thrown: unknown) => setError(describeError(thrown)));
  }, [fileId]);

  async function load(backup: Backup) {
    try {
      const text = await readBackup(fileId, backup.id);
      edit((document) => replaceText(document, text));
      onClose();
    } catch (thrown) {
      setError(describeError(thrown));
    }
  }

  return (
    <Dialog title="Backups" onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
      <div className="flex flex-col gap-3">
        <p className="break-all">{file.path}</p>
        <p className="text-neutral-600 dark:text-neutral-400">
          Opening a backup only changes the editor. Nothing is written until you save, and you can
          undo it.
        </p>
        {error && <Notice look="error">{error}</Notice>}
        {backups?.length === 0 && <p>There are no backups yet. The first save makes one.</p>}
        <ul className="flex flex-col gap-1">
          {backups?.map((backup) => {
            const date = dateFormat.format(backup.createdAt);
            return (
              <li key={backup.id} className="flex items-center gap-2">
                <span className="mr-auto">
                  {date}
                  {backup.isOriginal && " (original)"}
                </span>
                <Button aria-label={`Open backup from ${date}`} onClick={() => load(backup)}>
                  Open
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
    </Dialog>
  );
}
