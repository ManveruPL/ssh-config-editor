import { useState } from "react";

import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { Notice } from "../../components/Notice";
import { stringifyConfig, type Warning } from "../../core/config";
import { describeError, useEditor } from "../../editor/store";
import { DiffView } from "./DiffView";

const withoutCr = (text: string) => text.replaceAll("\r\n", "\n");

type Props = {
  warnings: Warning[];
  /** Opened to compare with a change by another program. */
  changedOnDisk: boolean;
  onClose: () => void;
};

export function SaveDialog({ warnings, changedOnDisk, onClose }: Props) {
  const file = useEditor((state) => state.file);
  const before = useEditor((state) => state.savedText);
  const after = useEditor((state) => stringifyConfig(state.document));
  const save = useEditor((state) => state.save);
  const discardChanges = useEditor((state) => state.discardChanges);
  const [conflict, setConflict] = useState(changedOnDisk);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    setSaving(true);
    setError("");
    try {
      if ((await save()) === "saved") {
        onClose();
        return;
      }
      setConflict(true);
    } catch (thrown) {
      setError(describeError(thrown));
    }
    setSaving(false);
  }

  return (
    <Dialog
      wide
      title={conflict ? "The file changed on disk" : "Review changes"}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Keep editing</Button>
          {conflict && (
            <Button
              onClick={() => {
                discardChanges();
                onClose();
              }}
            >
              Use the version on disk
            </Button>
          )}
          <Button look="primary" disabled={saving || Boolean(file?.readOnly)} onClick={confirm}>
            {conflict ? "Replace with mine" : "Save"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {conflict ? (
          <Notice look="warning">
            Another program changed this file, and nothing of yours has been saved. Below, your
            version is compared with the one on disk. Replacing it removes everything marked in red.
          </Notice>
        ) : (
          <p className="break-all text-neutral-600 dark:text-neutral-400">{file?.path}</p>
        )}
        {error && <Notice look="error">Not saved. {error}</Notice>}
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
          {file?.hash ? "A backup of the current file is kept." : "This creates the file."}
        </p>
      </div>
    </Dialog>
  );
}
