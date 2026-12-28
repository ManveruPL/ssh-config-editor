import { useEffect, useState } from "react";

import { Button } from "../../components/Button";
import { Notice } from "../../components/Notice";
import { describeError, isDirty, useEditor } from "../../editor/store";

const INTERVAL = 2000;

/** Tells when another program changes the file. Never replaces anything by itself. */
export function DiskChange({ dirty, onCompare }: { dirty: boolean; onCompare: () => void }) {
  const { changedOnDisk, checkDisk, readDisk, discardChanges } = useEditor();
  const [error, setError] = useState("");

  useEffect(() => {
    // If the file cannot be read now, saving or reloading will say so.
    const check = () => void checkDisk().catch(() => undefined);
    const timer = setInterval(() => {
      if (!document.hidden) check();
    }, INTERVAL);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [checkDisk]);

  async function readAgain() {
    try {
      await readDisk();
      setError("");
      if (!dirty) discardChanges();
      // The other program may have made exactly the same change.
      else if (isDirty(useEditor.getState())) onCompare();
    } catch (thrown) {
      setError(describeError(thrown));
    }
  }

  if (!changedOnDisk) return null;
  return (
    <Notice look="warning">
      <div className="flex items-center gap-2">
        <p className="mr-auto" role="alert">
          Another program changed this file.
          {dirty && " Your unsaved changes are still here."}
          {error && ` It could not be read: ${error}`}
        </p>
        <Button onClick={readAgain}>{dirty ? "Compare with mine" : "Reload"}</Button>
      </div>
    </Notice>
  );
}
