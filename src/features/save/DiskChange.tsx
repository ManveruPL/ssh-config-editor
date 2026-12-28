import { useEffect, useState } from "react";

import { Button } from "../../components/Button";
import { Notice } from "../../components/Notice";
import { describeError, type EditorFile, isDirty, useEditor } from "../../editor/store";

const INTERVAL = 2000;

/** Tells when another program changes a file. Never replaces anything by itself. */
export function DiskChanges({ onCompare }: { onCompare: () => void }) {
  const files = useEditor((state) => state.files);
  const checkDisk = useEditor((state) => state.checkDisk);
  const followIncludes = useEditor((state) => state.followIncludes);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) void checkDisk();
    }, INTERVAL);
    const handleFocus = () => {
      void checkDisk();
      // A file may have been added to an included folder. If this fails, nothing changes.
      void followIncludes().catch(() => undefined);
    };
    window.addEventListener("focus", handleFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", handleFocus);
    };
  }, [checkDisk, followIncludes]);

  return files
    .filter((file) => file.changedOnDisk)
    .map((file) => <DiskChange key={file.fileId} file={file} onCompare={onCompare} />);
}

function DiskChange({ file, onCompare }: { file: EditorFile; onCompare: () => void }) {
  const [error, setError] = useState("");
  const dirty = isDirty(file);

  async function readAgain() {
    const { readDisk, discardChanges, followIncludes } = useEditor.getState();
    try {
      await readDisk(file.fileId);
      if (!dirty) {
        discardChanges(file.fileId);
        await followIncludes();
        return;
      }
      // The other program may have made exactly the same change.
      const now = useEditor.getState().files.find(({ fileId }) => fileId === file.fileId);
      if (now?.conflict) onCompare();
    } catch (thrown) {
      setError(describeError(thrown));
    }
  }

  return (
    <Notice look="warning">
      <div className="flex items-center gap-2">
        <p className="mr-auto min-w-0 break-words" role="alert">
          Another program changed {file.path}.{dirty && " Your unsaved changes are still here."}
          {error && ` It could not be read: ${error}`}
        </p>
        <Button onClick={readAgain}>{dirty ? "Compare with mine" : "Reload"}</Button>
      </div>
    </Notice>
  );
}
