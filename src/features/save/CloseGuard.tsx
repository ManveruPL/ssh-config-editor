import { useEffect, useState } from "react";

import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { closeWindow, onCloseRequested } from "../../lib/tauri";

/** Asks before the window closes with unsaved changes. */
export function CloseGuard({ dirty, onReview }: { dirty: boolean; onReview: () => void }) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!dirty) return undefined;
    return onCloseRequested(() => setAsking(true));
  }, [dirty]);

  if (!asking || !dirty) return null;
  return (
    <Dialog
      title="Close without saving?"
      onClose={() => setAsking(false)}
      actions={
        <>
          <Button look="danger" onClick={closeWindow}>
            Discard changes
          </Button>
          <Button onClick={() => setAsking(false)}>Keep editing</Button>
          <Button
            look="primary"
            onClick={() => {
              setAsking(false);
              onReview();
            }}
          >
            Review and save
          </Button>
        </>
      }
    >
      Your changes to the SSH config have not been saved.
    </Dialog>
  );
}
