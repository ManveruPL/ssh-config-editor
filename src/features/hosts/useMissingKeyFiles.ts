import { useEffect, useMemo, useState } from "react";

import { lineArguments, sameKeyword, type Warning } from "../../core/config";
import type { EditorFile } from "../../editor/store";
import { missingKeyFiles } from "../../lib/tauri";

const TYPING_PAUSE = 400;

/** Warnings by file id for key files that do not exist. Checked again when the window gets focus. */
export function useMissingKeyFiles(files: readonly EditorFile[]): (fileId: string) => Warning[] {
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const uses = useMemo(() => files.flatMap(findUses), [files]);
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
    () => (fileId) =>
      uses
        .filter((use) => use.fileId === fileId && missing.has(use.path))
        .map(({ blockId, lineId, path }) => ({
          blockId,
          lineId,
          message: `The key file “${path}” does not exist.`,
        })),
    [uses, missing],
  );
}

function findUses({ fileId, document }: EditorFile) {
  return document.blocks.flatMap((block) =>
    block.body
      .filter((line) => line.kind === "directive" && sameKeyword(line.keyword, "identityfile"))
      .map((line) => ({
        fileId,
        blockId: block.id,
        lineId: line.id,
        path: lineArguments(line)[0] ?? "",
      })),
  );
}
