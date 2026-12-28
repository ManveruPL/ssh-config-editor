import { useEffect, useMemo, useState } from "react";

import { type ConfigDocument, lineArguments, sameKeyword, type Warning } from "../../core/config";
import { missingKeyFiles } from "../../lib/tauri";

const TYPING_PAUSE = 400;

/** Warnings for key files that do not exist. Checked again when the window gets focus. */
export function useMissingKeyFiles(document: ConfigDocument): Warning[] {
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const uses = useMemo(() => findUses(document), [document]);
  // A string, so that edits elsewhere in the document do not start another check.
  const paths = JSON.stringify([...new Set(uses.map((use) => use.path))]);

  useEffect(() => {
    let outdated = false;
    async function check() {
      const found = await missingKeyFiles(JSON.parse(paths) as string[]).catch(() => []);
      if (!outdated) setMissing(new Set(found));
    }
    const timer = setTimeout(check, TYPING_PAUSE);
    window.addEventListener("focus", check);
    return () => {
      outdated = true;
      clearTimeout(timer);
      window.removeEventListener("focus", check);
    };
  }, [paths]);

  return useMemo(
    () =>
      uses
        .filter((use) => missing.has(use.path))
        .map(({ blockId, lineId, path }) => ({
          blockId,
          lineId,
          message: `The key file “${path}” does not exist.`,
        })),
    [uses, missing],
  );
}

function findUses(document: ConfigDocument) {
  return document.blocks.flatMap((block) =>
    block.body
      .filter((line) => line.kind === "directive" && sameKeyword(line.keyword, "identityfile"))
      .map((line) => ({ blockId: block.id, lineId: line.id, path: lineArguments(line)[0] ?? "" })),
  );
}
