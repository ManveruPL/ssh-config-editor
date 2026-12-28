import { useState } from "react";

import { Button } from "../../components/Button";
import { describeError, useEditor } from "../../editor/store";
import { pickKeyFile } from "../../lib/tauri";
import { writeOption } from "./options";

export function ChooseKeyFile({ blockId, index }: { blockId: string; index: number }) {
  const edit = useEditor((state) => state.edit);
  const [error, setError] = useState("");

  async function choose() {
    try {
      const path = await pickKeyFile();
      setError("");
      if (path) edit((document) => writeOption(document, blockId, "IdentityFile", path, index));
    } catch (thrown) {
      setError(describeError(thrown));
    }
  }

  return (
    <>
      <Button aria-label="Choose a key file" onClick={choose}>
        Choose…
      </Button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
