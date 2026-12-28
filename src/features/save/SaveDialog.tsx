import { useState } from "react";

import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { Notice } from "../../components/Notice";
import { stringifyConfig, type Warning } from "../../core/config";
import { describeError, type EditorFile, isDirty, useEditor } from "../../editor/store";
import { DiffView } from "./DiffView";

const withoutCr = (text: string) => text.replaceAll("\r\n", "\n");

type Props = { warnings: ReadonlyMap<string, Warning[]>; onClose: () => void };

/** Shows what changes in each file before anything is written. */
export function SaveDialog({ warnings, onClose }: Props) {
  const files = useEditor((state) => state.files).filter(isDirty);
  const save = useEditor((state) => state.save);
  const discardChanges = useEditor((state) => state.discardChanges);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<ReadonlyMap<string, unknown>>(new Map());
  const conflict = files.some((file) => file.conflict);

  function closeWhenDone() {
    if (!useEditor.getState().files.some(isDirty)) onClose();
  }

  async function confirm() {
    setSaving(true);
    setErrors(await save());
    setSaving(false);
    closeWhenDone();
  }

  return (
    <Dialog
      wide
      title={conflict ? "The file changed on disk" : "Review changes"}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Keep editing</Button>
          <Button look="primary" disabled={saving || files.length === 0} onClick={confirm}>
            {conflict ? "Replace with mine" : "Save"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        {files.map((file) => (
          <FileChanges
            key={file.fileId}
            file={file}
            warnings={warnings.get(file.fileId) ?? []}
            error={errors.get(file.fileId)}
            onDiscard={() => {
              discardChanges(file.fileId);
              closeWhenDone();
            }}
          />
        ))}
      </div>
    </Dialog>
  );
}

type FileChangesProps = {
  file: EditorFile;
  warnings: Warning[];
  error: unknown;
  onDiscard: () => void;
};

function FileChanges({ file, warnings, error, onDiscard }: FileChangesProps) {
  const before = file.savedText;
  const after = stringifyConfig(file.document);
  return (
    <section aria-label={file.path} className="flex flex-col gap-3">
      <h3 className="font-medium break-all">{file.path}</h3>
      {file.conflict && (
        <Notice look="warning">
          <p>
            Another program changed this file, and nothing of yours has been saved to it. Below,
            your version is compared with the one on disk. Replacing it removes everything marked in
            red.
          </p>
          <Button className="mt-2" onClick={onDiscard}>
            Use the version on disk
          </Button>
        </Notice>
      )}
      {error !== undefined && <Notice look="error">Not saved. {describeError(error)}</Notice>}
      <DiffView before={before} after={after} />
      {before !== after && withoutCr(before) === withoutCr(after) && (
        <p>Only the line endings change.</p>
      )}
      {warnings.length > 0 && (
        <Notice look="warning">
          <p className="font-medium">Worth checking first:</p>
          <ul className="list-disc pl-5">
            {warnings.map((warning) => (
              <li key={`${warning.lineId} ${warning.message}`}>{warning.message}</li>
            ))}
          </ul>
        </Notice>
      )}
      <p className="text-neutral-600 dark:text-neutral-400">
        {file.hash ? "A backup of the current file is kept." : "This creates the file."}
      </p>
    </section>
  );
}
